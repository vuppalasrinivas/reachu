# External dependencies & integration requirements

## Runtime services

| Dependency              | Local                                         | Production                  | Used from                                                                                   |
| ----------------------- | --------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------- |
| PostgreSQL 16           | `postgres:16-alpine` container                | AWS RDS / any managed PG    | api, worker                                                                                 |
| Redis 7                 | `redis:7-alpine` container                    | ElastiCache / Upstash (TLS) | api (enqueue, throttling later), worker                                                     |
| Email (SMTP)            | `MAIL_TRANSPORT=console` (logs reset links)   | SES / any SMTP              | worker                                                                                      |
| AWS S3                  | not used yet (imports are staged in Postgres) | S3 bucket, private, SSE-S3  | uploaded header media and large exports (later; campaigns take a public https link for now) |
| Meta WhatsApp Cloud API | `WHATSAPP_PROVIDER=mock`                      | `WHATSAPP_PROVIDER=meta`    | api (connect/verify), worker (send, sync)                                                   |
| Cashfree Subscriptions  | `CASHFREE_ENV=sandbox` with test keys, or off | `CASHFREE_ENV=production`   | api (Reachu's own plans: checkout, webhook, cancel), web (checkout script)                  |

## Meta WhatsApp Cloud API

### Getting a test number

1. A **Meta developer account** and a **Business app** (type "Business") at developers.facebook.com.
2. Add the **WhatsApp** product to the app. Meta then creates:
   - a **test WABA** and a **test phone number** (it can message up to 5 verified recipient numbers),
   - a **temporary access token** (24 h).
3. Note these values:
   - `WHATSAPP_APP_ID`, `WHATSAPP_APP_SECRET` (App settings → Basic)
   - Test **Phone Number ID** and **WABA ID** (WhatsApp → API Setup)
4. For a non-expiring token, create a **System User** in Business Manager, assign the app and WABA, and generate a token with `whatsapp_business_messaging` and `whatsapp_business_management` scopes.
5. **Webhooks:** set the callback URL to `https://<public-host>/api/v1/webhooks/whatsapp` and the verify token to `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, then subscribe to the `messages` and `message_template_status_update` fields. For local development, use a tunnel (ngrok / cloudflared).

**Meta's developer test account** (the free test number from the WhatsApp use case) can send messages and report delivery, but Graph refuses to list its phone numbers or templates: code 100, subcode 2388339, "This API is not supported for this WhatsApp Business Account". The app handles this:

- When connecting, the ownership check is skipped. The token must still see the number, and numbers stay unique per business.
- Template sync keeps the number connected and shows **Add template**, so an admin can enter Meta's templates by hand. Use the **hello_world** fill (`en_US`, utility).
- Templates created in the app (**Create template**) are checked by id on each sync. If Meta refuses template creation for the account, the builder says so; create the template in WhatsApp Manager and add it by hand.
- The test number can only message the up to 5 recipient numbers verified on Meta's API Setup page.

A production number has none of these limits.

### Embedded Signup (production onboarding)

- Requires a verified Business, App Review for `whatsapp_business_management` and `whatsapp_business_messaging`, and becoming a **Tech Provider**.
- The frontend loads the Facebook JS SDK with `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID`. The SDK returns a short-lived `code` plus `waba_id` and `phone_number_id` through the session-info message event.
- The API exchanges the `code` server-side (`/oauth/access_token` with the app secret) for a business token, subscribes the app to the WABA (`POST /{waba_id}/subscribed_apps`), registers the phone number if needed, and stores the token encrypted.
- The code exchange never happens in the browser, and tokens are never returned to it.

### A business's own Meta app (before Tech Provider status)

Until Reachu is a verified Tech Provider, a business can still connect with a Meta app of its own:

- It creates a Meta app and WhatsApp Business Account in its **own** business portfolio, a system-user token for that app, and adds a payment method (Meta bills it directly).
- In Reachu: WhatsApp Accounts → Connect with an access token, ticking "This token is from my own Meta app" and giving the App ID and App secret (App settings → Basic).
- Reachu inspects the token with that app's credentials (it must belong to that app), subscribes that app to the WABA (`POST /{waba_id}/subscribed_apps`), and stores the secret encrypted (`own_app_secret_encrypted`).
- The account card then shows a callback URL, `/api/v1/webhooks/whatsapp/accounts/<account id>`, and a per-number verify token. The business pastes both into its app (WhatsApp → Configuration) and subscribes the `messages` and `message_template_status_update` fields.
- That endpoint checks signatures with that app's secret and stores events **only for that number and its WABA**; anything else in the payload is dropped, so one business's app can't write into another business's account. Disconnecting wipes the secret, after which the endpoint answers `403`.

### Configuration

| Variable                                 | Needed for                                               | Notes                                                                                              |
| ---------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `ENCRYPTION_KEY`                         | always                                                   | 32 bytes base64 (`openssl rand -base64 32`). Changing it means every number has to be reconnected. |
| `WHATSAPP_PROVIDER`                      | always                                                   | `mock` (default, refused in production) or `meta`                                                  |
| `WHATSAPP_GRAPH_VERSION`                 | meta                                                     | default `v26.0` (current when written). Meta supports each version for about two years.            |
| `WHATSAPP_APP_ID`, `WHATSAPP_APP_SECRET` | token expiry checks, Embedded Signup, webhook signatures | set both or neither; required in production with `meta`                                            |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN`          | webhook subscription                                     | any random string of 16+ characters; required in production with `meta`                            |
| `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID`     | Embedded Signup                                          | the button appears only when this and the app credentials are set                                  |

**Connecting a number:**

- With **an access token** (test numbers, or a system-user token): the API checks the token (`debug_token`, when app credentials are set), reads the phone number, and confirms the number belongs to the WABA. Then it stores the token encrypted and queues a template sync.
- With **Embedded Signup**: the browser sends only the popup's `code`, `waba_id` and `phone_number_id`. The API exchanges the code, runs the same checks, subscribes the app to the WABA, and registers the number for Cloud API if it isn't already. Registration sets a random two-step PIN that is not stored; the business can reset it in WhatsApp Manager.

**Error handling:** Graph code 190 (invalid or expired token) marks the account `token_expired`. Throttling codes, 5xx responses and network errors are treated as temporary: the account status is left alone and sync jobs retry. Anything else marks the account `error` and stores Meta's message.

### Graph endpoints used

| Purpose              | Endpoint                                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Send template        | `POST /{phone_number_id}/messages`                                                                                                                       |
| List templates       | `GET /{waba_id}/message_templates?fields=id,name,language,status,category,parameter_format,rejected_reason,components`                                   |
| Create template      | `POST /{waba_id}/message_templates` with `{ name, language, category, parameter_format: "positional", components }`                                      |
| Delete template      | `DELETE /{waba_id}/message_templates?hsm_id={template_id}&name={name}` (one language version)                                                            |
| Template status      | `GET /{template_id}?fields=status,category,rejected_reason`                                                                                              |
| Header sample upload | `POST /{app_id}/uploads?file_name&file_length&file_type`, then `POST /{upload_id}` with the bytes (`Authorization: OAuth …`, `file_offset: 0`) → `{ h }` |
| Phone details        | `GET /{phone_number_id}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier`                                                   |
| Debug token          | `GET /debug_token?input_token=…`                                                                                                                         |
| Subscribe app        | `POST /{waba_id}/subscribed_apps`                                                                                                                        |
| WABA numbers         | `GET /{waba_id}/phone_numbers?fields=id`                                                                                                                 |
| Code exchange        | `GET /oauth/access_token?client_id&client_secret&code`                                                                                                   |
| Register             | `POST /{phone_number_id}/register` `{ messaging_product, pin }`                                                                                          |

### Constraints that shape the design

- **Business-initiated conversations require an approved template.** Free-form text is allowed only within 24 h of a user message.
- **Messaging limits** (tiers: 250 → 1K → 10K → 100K → unlimited unique users per 24 h). Campaign validation compares the eligible count with the tier minus messages accepted in the last 24 hours.
- **Throughput:** about 80 msg/s per phone number by default. The worker limiter defaults to 20/s.
- **Pricing:** Meta charges per delivered template message, by category and recipient country. Estimates use the `rate_cards` table. It is seeded with Meta's India INR card effective 1 Oct 2026: marketing ₹0.8631, utility and authentication ₹0.1150. When Meta publishes new rates, add a row with a new `version` and `effective_from` (SQL or a migration); never edit a card in use. Status webhooks give `pricing.category` and `pricing.billable`, which set each message's charge (see ARCHITECTURE §7a).
- **Pricing analytics:** `GET /{waba-id}?fields=pricing_analytics.start(…).end(…).granularity(DAILY).dimensions(PRICING_CATEGORY,PRICING_TYPE,COUNTRY)` gives Meta's approximate cost per day, and `?fields=currency` gives the account's billing currency. The worker reads them every 6 hours, for direct Meta numbers, with the stored business token. Meta's developer test accounts may refuse the call; the reason is shown on the billing page. Meta's invoice is final.
- **Quality rating:** low quality or many blocks reduce limits. Respect opt-outs (STOP keywords) immediately.
- **Retryable vs permanent errors:** 130429 / 131056 (rate limits), other throttling codes, 5xx and network errors are retried with backoff. 131026 (undeliverable) and other recipient errors fail that recipient. Token errors (190), policy/account blocks (368, 131031), payment problems (131042) and template problems (132001, 132015, 132016) pause the whole campaign.

### Webhooks (Phase 5)

Subscribe the app's **WhatsApp Business Account** webhook to the `messages` and `message_template_status_update` fields (App Dashboard → WhatsApp → Configuration). Callback URL `https://<api host>/api/v1/webhooks/whatsapp`, verify token = `WHATSAPP_WEBHOOK_VERIFY_TOKEN`. Every POST is signed with the app secret (`X-Hub-Signature-256: sha256=<hex HMAC of the raw body>`), and an unsigned or wrongly signed POST gets `403`.

| Payload part                     | Used for                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `value.metadata.phone_number_id` | which business the event belongs to                                                                          |
| `value.statuses[]`               | `sent`, `delivered`, `read`, `failed` (+ `errors[0].code/title`, `pricing.category`); other statuses ignored |
| `value.messages[]`               | replies: `text.body`, `button.text`, `interactive.button_reply/list_reply.title`; media counts as a reply    |

Meta retries a webhook that doesn't get `200` and may deliver events late, twice, or out of order; the dedupe key and status ranks absorb all three (ARCHITECTURE §7). Failure codes worth knowing: 131049 (not delivered to protect ecosystem engagement, often marketing-message limits per user), 131026 (undeliverable), 131047 (24-hour window closed, for free-form messages).

### Sending a template (Phase 4)

`POST /{phone_number_id}/messages` with `{ messaging_product: "whatsapp", recipient_type: "individual", to: "<digits>", type: "template", template: { name, language: { code }, components } }`. `components` is built by `buildMessageComponents` in `@wa/whatsapp`: a header parameter (text, or `{ type: "image" | "video" | "document", <type>: { link } }`), body parameters in `{{1}}, {{2}}` order (named templates add `parameter_name`), and one `{ type: "button", sub_type: "url", index }` entry per URL button with a variable. Parameter values are collapsed to single spaces, because WhatsApp rejects newlines and tabs. The response's `messages[0].id` (`wamid…`) is stored.

## Wati (optional BSP connection)

[Wati](https://www.wati.io) is a Meta Business Solution Provider. A business that already has a Wati workspace can connect it instead of a direct Meta app: **WhatsApp Accounts → Connect with Wati**, then paste the **Base URL** and **API key** from Wati → Developers. The workspace's default WhatsApp channel is used, and Meta direct stays the main path.

- **API used:** Wati API V3, `{host}/api/ext/v3/...` with `Authorization: Bearer <key>` ([docs.wati.io](https://docs.wati.io/reference/introduction)). `GET /channels` checks the key and returns the number. `GET /messageTemplates` (paged, 100 per page) lists templates, which are converted to Meta's header/body/footer/buttons shape.
- **Address check:** the server only sends a Wati key to `https://*.wati.io` with no extra path, port or credentials. The workspace id is taken from the Base URL. Other addresses are rejected before any request, which prevents SSRF.
- **Errors:** 401 (empty body) means the key was rejected and the account is marked `token_expired`. 403 is a permanent error (missing scope or plan). 429 and 5xx are temporary.
- **Sandbox:** Wati's shared sandbox number is for testing only. Messaging real customers needs the business's own number connected inside Wati.
- **Costs:** a Wati subscription on top of Meta's message fees.
- **Not available through Wati:** Embedded Signup, quality rating and messaging-limit tier (Wati doesn't return them).
- **Sending:** `POST /api/ext/v3/messageTemplates/send` with one recipient per call: `{ template_name, broadcast_name: <campaign name>, recipients: [{ phone_number: "<digits>", local_message_id: <recipient id>, custom_params: [{ name: "1", value }] }] }`. Parameters bind by placeholder name (`{{1}}` → `"1"`). HTTP 200 can still carry `success: false` or per-recipient `errors`; both fail the recipient. Wati returns no WhatsApp message id, so `wati-<recipient id>` is stored.
- **Sending limits through Wati:** media headers use the media approved with the template (no link needed). Templates with header or URL-button variables are blocked, because Wati doesn't document how to pass them. Messaging-limit checks are skipped (Wati doesn't report the tier).
- **No delivery reports through Wati:** Wati's webhooks are configured in Wati and use their own format, and Wati sends return no WhatsApp message id to match. Wati campaigns show "accepted" only, and the UI says so.
- **Not yet verified with a live send:** that the name `"1"` fills `{{1}}`, the phone format (digits without `+` is used, as in Wati's examples), and whether the sandbox can message numbers that haven't messaged it first.

## Compliance (India)

- **DPDP Act 2023:** collect consent with notice, honour withdrawal, keep consent evidence, support erasure, and report breaches. The platform acts as a _data processor_ for each business, which is the _data fiduciary_ for its contacts.
- **Meta WhatsApp Business Policy:** opt-in is mandatory before business-initiated messages. Opt-out requests must be honoured. Prohibited content categories apply. Replies such as STOP or UNSUBSCRIBE (direct Meta numbers) opt the person out automatically, and START afterwards opts them back in; for Wati numbers, record opt-outs in the app (suppression list or contact consent).
- **TRAI/TCCCPR** applies to SMS and voice, not WhatsApp, but the same consent hygiene is applied.

## npm packages (main)

| Area    | Packages                                                                                                                                                                                                             |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API     | `@nestjs/*`, `@prisma/client`, `@prisma/adapter-pg`, `argon2`, `cookie-parser`, `helmet`, `@nestjs/throttler`, `bullmq`, `zod`                                                                                       |
| Worker  | `bullmq`, `ioredis`, `pino`                                                                                                                                                                                          |
| Web     | `next`, `react`, `tailwindcss`, `react-hook-form`, `@hookform/resolvers`, `zod`, `lucide-react`, `sonner`, Radix primitives (shadcn/ui)                                                                              |
| Later   | `libphonenumber-js` (Phase 2), `papaparse`, `exceljs` (Phase 2), `@aws-sdk/client-s3` (Phase 2), Cashfree is called over plain `fetch`, with no SDK package. Charts are plain HTML/CSS, so there is no chart library |
| Tooling | `typescript`, `eslint`, `prettier`, `jest`/`vitest`, `supertest`                                                                                                                                                     |
