# API structure

Base URL: `/api/v1`. JSON only. In the browser, the API is reached through the Next.js rewrite (`/api/*` → `API_INTERNAL_URL`), so cookies are same-origin.

## Conventions

- **Auth:** every route requires a valid access token unless it is marked _public_. The token is read from the `wa_access` cookie or the `Authorization: Bearer` header.
- **Tenancy:** the business is taken from the token's `bid` claim. It is never accepted from the path or body.
- **Validation:** request bodies are validated with Zod schemas from `@wa/shared`. An invalid body returns `400` with a `fieldErrors` map.
- **Errors:** errors use one shape:
  ```json
  {
    "statusCode": 400,
    "error": "Bad Request",
    "message": "Validation failed",
    "fieldErrors": { "email": ["Invalid email"] },
    "requestId": "…"
  }
  ```
- **Pagination:** list routes use `?page=1&pageSize=25` (max 100) and respond `{ "data": [...], "meta": { "page", "pageSize", "total" } }`.
- **Roles:** `owner > admin > member`. Mutating business-level settings needs `admin` or above.
- **Rate limits:** the global limit is 100 requests/min/IP. `login`, `register`, `forgot-password` and `reset-password` allow 5–10 requests/min/IP.

## Phase 1 endpoints (implemented)

### Health

| Method | Path      | Auth   | Description             |
| ------ | --------- | ------ | ----------------------- |
| GET    | `/health` | public | `{ status, db, redis }` |

### Auth

| Method | Path                        | Auth                      | Body                                                                    | Response                                     |
| ------ | --------------------------- | ------------------------- | ----------------------------------------------------------------------- | -------------------------------------------- |
| POST   | `/auth/register`            | public                    | `{ fullName, email, password, businessName, businessCategory, phone? }` | `201` `{ user, business }` + cookies         |
| POST   | `/auth/login`               | public                    | `{ email, password }`                                                   | `200` `{ user, business }` + cookies         |
| POST   | `/auth/refresh`             | refresh cookie            | –                                                                       | `200` `{ user, business }` + rotated cookies |
| POST   | `/auth/logout`              | refresh cookie (optional) | –                                                                       | `204`, session revoked, cookies cleared      |
| POST   | `/auth/forgot-password`     | public                    | `{ email }`                                                             | `202` (always)                               |
| POST   | `/auth/reset-password`      | public                    | `{ token, password }`                                                   | `204`                                        |
| POST   | `/auth/verify-email`        | public                    | `{ token }`                                                             | `204`; `400` if invalid, used or expired     |
| POST   | `/auth/resend-verification` | user (3/min)              | –                                                                       | `202`; `409` if already verified             |
| GET    | `/auth/me`                  | user                      | –                                                                       | `{ user, business, role }`                   |

Password policy: 8–128 characters with at least one letter and one digit.

Email verification: `register` emails a single-use link (`/verify-email?token=…`, valid `EMAIL_VERIFICATION_TTL_HOURS`, default 48). A new link invalidates earlier ones. `user.emailVerified` is on every session response. Until it is `true`, `POST /campaigns/:id/start` and `/schedule` return `403`.

### Businesses

| Method | Path                          | Auth   | Description                                                       |
| ------ | ----------------------------- | ------ | ----------------------------------------------------------------- |
| GET    | `/businesses/current`         | member | Current business profile                                          |
| PATCH  | `/businesses/current`         | admin  | Update name, category, phone, email, city, state, timezone, gstin |
| GET    | `/businesses/current/members` | member | List members with roles                                           |

### Team

| Method | Path                    | Role   | Description                                                                                                                                                                                                               |
| ------ | ----------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/team`                 | member | `{ members, invites }`: members with roles, and invitations not yet accepted or expired                                                                                                                                   |
| POST   | `/team/invites`         | admin  | `{ email, role: admin \| member }` → team. Emails a link valid 7 days; inviting the same email again replaces the link. Only the owner invites admins. `409` if the email is on the team or has another business (10/min) |
| DELETE | `/team/invites/:id`     | admin  | Cancels an invitation                                                                                                                                                                                                     |
| PATCH  | `/team/members/:id`     | owner  | `{ role: admin \| member }`                                                                                                                                                                                               |
| DELETE | `/team/members/:id`     | admin  | Removes the person and revokes their sessions here (their current access token lasts up to 15 minutes). Admins remove members only; nobody removes the owner or themselves                                                |
| POST   | `/team/invites/preview` | public | `{ token }` → `{ businessName, email, role, inviterName }`; `400` if the link is invalid, used or expired (10/min)                                                                                                        |
| POST   | `/team/invites/accept`  | public | `{ token, fullName, password }` → session, with cookies set. Creates the login (email counts as verified) or, for a former member with no business, sets a new password (10/min)                                          |

A login belongs to one business for now, so an email that already has a business cannot be invited.

### Notifications

| Method | Path                      | Role   | Description                                                                   |
| ------ | ------------------------- | ------ | ----------------------------------------------------------------------------- |
| GET    | `/notifications`          | member | `{ items, unreadCount }`: the caller's 50 newest in the current business      |
| POST   | `/notifications/:id/read` | member | Marks one read → the same list; `404` for someone else's                      |
| POST   | `/notifications/read-all` | member | Marks all of the caller's notifications in this business read → the same list |

Each notice below is shown in the app (bell in the sidebar, `/notifications` page; it refreshes every minute) and sent by email, to the business's owner and admins by the worker (campaigns, templates) and the API (plans): a campaign finished, was paused, or could not start; a template was approved or rejected (from Meta's webhook or a template sync; templates seen for the first time are not announced); a plan payment failed (`on_hold`); a paid plan was cancelled, with the date it ends.

## Phase 2 endpoints (implemented)

All routes need a signed-in member of the business (any role). Ids are UUIDv7. A malformed id returns `400` and another business's id returns `404`.

### Dashboard & profile

| Method | Path                 | Body                               | Response                                                                                                                                         |
| ------ | -------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/dashboard/summary` | –                                  | contact counts by consent per category (`contacts.consent.marketing/utility`), added in last 7 days, group count; campaign/WhatsApp placeholders |
| PATCH  | `/users/me`          | `{ fullName, phone? }`             | updated user                                                                                                                                     |
| POST   | `/users/me/password` | `{ currentPassword, newPassword }` | `204`; signs out every other session (5/min)                                                                                                     |

### Contacts

| Method | Path                     | Body / query                                                                | Notes                                                                                                                                                      |
| ------ | ------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/contacts`              | `?q&marketingConsent&utilityConsent&groupId&page&pageSize`                  | `q` matches name, email or phone digits                                                                                                                    |
| POST   | `/contacts`              | `{ phone, firstName?, lastName?, email?, attributes?, groupIds?, consent }` | `consent` is required. Opt-in needs `categories` (`marketing`, `utility`), `source` + `confirmed: true`. Suppressed numbers are saved as opted out of both |
| GET    | `/contacts/:id`          | –                                                                           | includes consent history and `suppressed`                                                                                                                  |
| PATCH  | `/contacts/:id`          | any create field except `consent`                                           | changing the phone resets consent to `unknown`                                                                                                             |
| DELETE | `/contacts/:id`          | –                                                                           | hard delete (erasure). An opt-out survives in the suppression list                                                                                         |
| POST   | `/contacts/:id/consents` | `{ status, categories, source, proof?, confirmed? }`                        | append-only history, per category. Opting out of every category adds to suppression; opt-in removes it                                                     |
| GET    | `/contacts/export`       | same filters as list                                                        | streamed CSV (UTF-8 BOM, formula-injection safe), audited                                                                                                  |

### Imports

| Method | Path                           | Body                                                                        | Notes                                                                                                          |
| ------ | ------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| POST   | `/contacts/imports`            | multipart `file` (CSV or XLSX, ≤ 5 MB, ≤ 50,000 rows, ≤ 50 columns)         | content is checked by magic bytes. Returns `{ id, headers, previewRows, rowCount, suggestedMapping }` (10/min) |
| POST   | `/contacts/imports/:id/commit` | `{ columnMapping[], consent, groupId?, duplicatePolicy?, defaultCountry? }` | `202`, enqueues the worker job. Exactly one `phone` column. `409` if already committed                         |
| GET    | `/contacts/imports/:id`        | –                                                                           | status, counts and up to 1,000 row issues with reasons                                                         |
| GET    | `/contacts/imports`            | –                                                                           | recent imports                                                                                                 |

`columnMapping` has one entry per column: `phone`, `firstName`, `lastName`, `email`, `attribute` or `ignore`. `duplicatePolicy` is `skip` (the default) or `update`. `update` merges fields and can move `unknown` to `opted_in`, but it never overrides an opt-out.

### Suppression list & groups

| Method | Path                                 | Body / query                        | Notes                                                       |
| ------ | ------------------------------------ | ----------------------------------- | ----------------------------------------------------------- |
| GET    | `/suppression-list`                  | `?q&page&pageSize`                  |                                                             |
| POST   | `/suppression-list`                  | `{ phone, note?, defaultCountry? }` | idempotent. Opts out the matching contact                   |
| DELETE | `/suppression-list/:id`              | –                                   | `204`. Does **not** opt the contact back in                 |
| GET    | `/contact-groups`                    | –                                   | with member counts                                          |
| POST   | `/contact-groups`                    | `{ name, description? }`            | `409` on a duplicate name                                   |
| GET    | `/contact-groups/:id`                | –                                   |                                                             |
| PATCH  | `/contact-groups/:id`                | `{ name?, description? }`           |                                                             |
| DELETE | `/contact-groups/:id`                | –                                   | `204`. Contacts are kept                                    |
| POST   | `/contact-groups/:id/members`        | `{ contactIds: [] }` (≤ 1000)       | `{ added, ignored }`. Ids from other businesses are ignored |
| POST   | `/contact-groups/:id/members/remove` | `{ contactIds: [] }`                | `{ removed }`                                               |

## Phase 3 endpoints (implemented)

Access tokens are accepted on connect only. They are stored encrypted and never returned: no response contains a token.

### WhatsApp accounts

| Method | Path                                    | Role   | Body                                                         | Notes                                                                                                                                                           |
| ------ | --------------------------------------- | ------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/whatsapp/config`                      | member | –                                                            | `{ provider: 'mock' \| 'meta', embeddedSignup: { appId, configId, graphVersion } \| null }`. Public values only                                                 |
| GET    | `/whatsapp/accounts`                    | member | –                                                            | status, number details, `isSimulated`, `lastError`, template count                                                                                              |
| POST   | `/whatsapp/accounts/manual`             | admin  | `{ wabaId, phoneNumberId, accessToken, appId?, appSecret? }` | checks the token, the number and that it belongs to the WABA, then stores it and queues a template sync (10/min)                                                |
| POST   | `/whatsapp/accounts/wati`               | admin  | `{ baseUrl, apiKey }`                                        | connects a Wati workspace's default WhatsApp channel. `baseUrl` must be `https://<host>.wati.io/<workspace id>`; a pasted `Bearer ` prefix is stripped (10/min) |
| POST   | `/whatsapp/accounts/embedded-signup`    | admin  | `{ code, wabaId, phoneNumberId }`                            | exchanges the code server-side, subscribes the app to the WABA, registers the number if needed. `400` unless configured                                         |
| POST   | `/whatsapp/accounts/:id/verify`         | admin  | –                                                            | re-checks the token and refreshes details. An expired token sets `token_expired`. `502` if Meta is unreachable (status kept)                                    |
| POST   | `/whatsapp/accounts/:id/sync-templates` | member | –                                                            | `202 { queued: true }`. Repeated clicks collapse into one job. `409` unless connected                                                                           |
| DELETE | `/whatsapp/accounts/:id`                | admin  | –                                                            | `204`. Wipes the token; templates are kept                                                                                                                      |

Errors from WhatsApp come back as `400` with `fieldErrors` on the field to fix (`accessToken`, `phoneNumberId`, `wabaId`, or `baseUrl` / `apiKey` for Wati). A number or Wati workspace already connected to another business returns `409`. Each account reports `provider` (`meta`, `mock` or `wati`) and, for Wati, `apiHost`.

### Templates

| Method | Path             | Query                          | Notes                                                                                              |
| ------ | ---------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| GET    | `/templates`     | `?q&status&category&accountId` | sorted by name. Templates deleted in Meta are hidden unless `status=deleted`                       |
| GET    | `/templates/:id` | –                              | includes `components` (Meta's shape) and `variables` (`header.1`, `body.first_name`, `button.0.1`) |

Preview is rendered in the browser with `renderTemplate()` from `@wa/shared`, the same function the sender uses, so no preview endpoint is needed.

### Creating templates for review

`POST /templates` (admin, 10/min) is `multipart/form-data` with:

- `definition`: JSON matching `createTemplateSchema`, i.e. `{ accountId, name, language, category: marketing|utility, headerFormat: none|text|image|video|document, headerText?, headerExample?, bodyText, bodyExamples[], footerText?, buttons[]: { type: quick_reply|url|phone_number, text, url?, urlExample?, phoneNumber? } }`. Body variables are numbered `{{1}}…{{n}}` in order, each with an example, and not at the very start or end. The text header allows one `{{1}}`. A URL button may end with `{{1}}` (then `urlExample` is required). At most 10 buttons, 2 URL buttons and 1 phone button; quick replies are sent before the others.
- `headerSample`: required for media headers. Image JPG/PNG up to 5 MB, video MP4 up to 16 MB, document PDF up to 16 MB. Uploaded to Meta with the Resumable Upload API (needs `WHATSAPP_APP_ID`), and the handle goes in `example.header_handle`.

Returns `201` with the template, usually `status: pending`, and `submittedAt` set; audited as `template.submit`. Errors: `400` validation (`fieldErrors`) or Meta refusing the template (its message is included); `400` with `fieldErrors.accountId` for an unknown or disconnected number; `409` for a name + language the number already has, for Wati numbers, for an expired token, or when Meta does not allow template creation for the account (developer test accounts); `502` when Meta can't be reached. Sync then records Meta's decision (see DATABASE `message_templates.submitted_at`).

### Deleting templates

`POST /templates/delete` (admin, 10/min) with `{ ids: uuid[] }` (1–100) returns `200 { deleted, removedLocally, failed: [{ id, name, reason }] }`. Each template is handled on its own:

- Kept when a campaign that may still send uses it (scheduled, queued, sending or paused), or when Meta refuses (e.g. developer test accounts, where Meta does not allow deleting through the API; Meta's message is passed on).
- Synced templates are deleted in Meta (`DELETE /{waba_id}/message_templates?hsm_id&name`, only this language version), then marked `deleted` here. Not found in Meta counts as deleted.
- Hand-added templates, and templates of Wati or disconnected numbers, are only removed from Reachu: deleted, or marked `deleted` if a campaign used them, so campaign history stays intact. Those of Wati or disconnected numbers are counted in `removedLocally`: they still exist in Wati / WhatsApp, and syncing a connected number brings them back.

Unknown ids and other businesses' templates are ignored. Each deletion is audited as `template.delete`.

### Hand-added templates

| Method | Path                               | Role  | Body                                                                                   | Notes                                                                                                                                                                                                                        |
| ------ | ---------------------------------- | ----- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/whatsapp/accounts/:id/templates` | admin | `{ name, language, category: utility\|marketing, headerText?, bodyText, footerText? }` | only when the account's `templatesNotListable` is true (Meta refuses to list its templates, e.g. developer test accounts); `409` otherwise or for a duplicate name + language. Stored as approved, `isManual: true`; audited |

## Phase 4 endpoints (implemented)

### Campaigns

| Method | Path                        | Role   | Body / query                                                        | Notes                                                                                                                                        |
| ------ | --------------------------- | ------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/campaigns`                | member | `?status&page&pageSize`                                             | newest first; `status=scheduled` sorts by `scheduledAt`                                                                                      |
| POST   | `/campaigns`                | member | `{ name, templateId, audience, variableMapping?, headerMediaUrl? }` | creates a `draft` on the template's number. Template and groups must belong to the business                                                  |
| GET    | `/campaigns/:id`            | member | –                                                                   | template, number, audience, mapping, counts (`recipients, pending, submitted, failed, skipped, cancelled`), `failureReason`                  |
| PATCH  | `/campaigns/:id`            | member | any create field                                                    | drafts only (`409` otherwise). Fields left out are unchanged                                                                                 |
| DELETE | `/campaigns/:id`            | member | –                                                                   | `204`, drafts only                                                                                                                           |
| POST   | `/campaigns/:id/validate`   | member | –                                                                   | `{ audience: { total, eligible, skipped: { suppressed, opted_out, no_consent } }, estimatedCostPaise, tier, errors[], warnings[], canSend }` |
| POST   | `/campaigns/:id/start`      | admin  | `{ confirm: true }`                                                 | re-validates; `400` with the reasons if anything blocks. Sets `queued` and enqueues dispatch (10/min)                                        |
| POST   | `/campaigns/:id/schedule`   | admin  | `{ scheduledAt }` ISO 8601 with offset                              | 2 minutes to 30 days ahead; re-validates (10/min)                                                                                            |
| POST   | `/campaigns/:id/pause`      | member | –                                                                   | `sending → paused`. Waiting messages stay queued                                                                                             |
| POST   | `/campaigns/:id/resume`     | admin  | –                                                                   | `paused → sending`; `409` unless the number is connected and the template approved                                                           |
| POST   | `/campaigns/:id/cancel`     | admin  | –                                                                   | from `scheduled, queued, sending, paused`; waiting recipients become `cancelled`                                                             |
| POST   | `/campaigns/:id/duplicate`  | member | –                                                                   | new draft "Copy of …" with the same template, audience and mapping                                                                           |
| GET    | `/campaigns/:id/recipients` | member | `?status&page&pageSize` (≤ 100)                                     | name, phone, status, `skipReason`, provider error code/message, attempts                                                                     |

`audience` is `{ "type": "all" }` or `{ "type": "groups", "groupIds": [...] }` (1–20 groups). `variableMapping` has one entry per template variable key (`header.1`, `body.first_name`, `button.0.1`): `{ "source": "field", "field": "first_name" | "last_name" | "full_name" | "phone" | "email" | "attribute", "attribute"?, "fallback" }` or `{ "source": "text", "value" }`. The fallback is required so no message goes out with a blank.

Validation blocks sending when: the number is not connected; the template is not approved, is an authentication template, has a location header, or (through Wati) has variables outside the body; a variable has no source; a media header has no link; nobody in the audience is eligible; or the eligible count exceeds the number's messaging limit minus messages accepted in the last 24 hours. Only contacts opted in to the template's consent category (`marketing` for marketing templates, `utility` otherwise) who are not on the suppression list are eligible. Start, schedule, pause, resume and cancel are audited.

## Phase 5 endpoints (implemented)

### Webhooks (called by Meta)

| Method | Path                              | Auth                                 | Notes                                                                                                                                                                                                                    |
| ------ | --------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/webhooks/whatsapp`              | public; `hub.verify_token`           | subscription check: returns `hub.challenge` as `text/plain` when `hub.mode=subscribe` and the token matches `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (constant-time compare); `403` otherwise                                     |
| POST   | `/webhooks/whatsapp`              | public; `X-Hub-Signature-256` (HMAC) | `200 { received }`. Verifies the HMAC-SHA256 of the raw body with `WHATSAPP_APP_SECRET`, splits the payload into events, stores new ones in `webhook_events` and queues them; `403` if the signature is missing or wrong |
| GET    | `/webhooks/whatsapp/accounts/:id` | public; `hub.verify_token`           | same handshake for a number connected with the business's own Meta app (`ownApp` on the account), with that number's verify token; `403` for any other number                                                            |
| POST   | `/webhooks/whatsapp/accounts/:id` | public; `X-Hub-Signature-256` (HMAC) | verifies with that number's own app secret and stores events for that number and its WABA only (others dropped); `403` without an own app, after disconnect, or with a wrong signature                                   |

Not throttled (Meta retries and sends bursts). Template status changes (`message_template_status_update`) name only the WhatsApp Business Account and are stored for every direct Meta number on it; the worker updates the template unless a sync saw a newer state. Events for numbers that are not direct Meta accounts on the platform are dropped. If the queue is down the events are still stored and Meta still gets `200`; the worker's sweep picks them up.

### Inbox

| Method | Path                               | Role   | Query / notes                                                                                                                                                                                                                                                            |
| ------ | ---------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/inbox/conversations`             | member | `?unread=true&q=&cursor=` → `{ items, nextCursor, unreadConversations }`, newest message first, 30 a page. `q` matches phone digits (3+), WhatsApp profile name or contact name. Each item has `contact` (or `null`), preview and `unreadCount`                          |
| GET    | `/inbox/conversations/:id`         | member | `?before=<ISO time>` → the conversation with its 100 newest messages before that time, oldest first: the customer's (`direction: "inbound"`, `kind`, `text`) and campaign messages sent to the contact from that number (`"outbound"`, `status`, `campaign`); `hasOlder` |
| POST   | `/inbox/conversations/:id/replies` | member | `{ type: "text", text }` (up to 4,096 characters) or `{ type: "template", templateId, values }` → `201` the sent message (`direction: "outbound"`, `sentBy`). Sent at once from the conversation's number; 30/min. See the rules below                                   |
| POST   | `/inbox/conversations/:id/read`    | member | `204`; clears the unread count for the whole team                                                                                                                                                                                                                        |
| DELETE | `/inbox/conversations/:id`         | admin  | `204`; deletes the customer's messages in it (audited as `inbox.delete_conversation`). Deleting a contact also deletes its conversations                                                                                                                                 |

The detail also has `serviceWindowEndsAt` (24 hours after the customer's last message), `optedOut` and `replyBlockedReason` (Wati, disconnected or expired number), and outbound messages carry `error` when delivery failed. Another business's conversation returns `404`. The web app refreshes the list every 15 seconds and an open thread every 10, and marks a thread read when it is opened.

Reply rules, all checked by the API:

- **Free text** only within WhatsApp's 24-hour customer service window (`409` after it; Meta's own refusal, code 131047, is reported the same way). Meta does not charge for these, so no charge row is written.
- **Templates** at any time: approved, of the conversation's number (`404` otherwise), not authentication, text or no header (media headers not yet), every variable filled (`400` with `fieldErrors` keyed `values.<key>`), and the customer must be a contact opted in to the template's category, as for campaigns (`409`). A charge row is written like a campaign message's, with no campaign, so billing totals include it.
- **Never** to a number on the opt-out list (`409`; after STOP the customer must reply START), nor from a Wati, disconnected or expired number (`409`). An expired token marks the number `token_expired`. Other WhatsApp refusals return `502` with WhatsApp's message.
- Replying marks the conversation read. Demo numbers get simulated delivery reports, as campaigns do.

### Analytics

| Method | Path                       | Role   | Query                          | Notes                                                                                                                                                                                                         |
| ------ | -------------------------- | ------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/analytics/overview`      | member | `?days=7\|30\|90` (default 30) | `{ days, timezone, totals: { campaigns, submitted, delivered, read, undelivered, awaitingReport, sendFailed, replied, optedOut }, daily: [{ date, submitted, delivered, read, undelivered }], topCampaigns }` |
| GET    | `/analytics/campaigns/:id` | member | –                              | `{ skipped: { suppressed, opted_out, no_consent }, failures: [{ stage: "send" \| "delivery", code, title, count }] }`; `404` for another business's campaign                                                  |

Messages are grouped by the calendar day (business timezone) they were accepted, then counted by their current status, so rates compare like with like. `delivered` includes read. `undelivered` means accepted then reported as failed; `sendFailed` means WhatsApp refused the send. The dashboard's `messages.failed` is the sum of both.

Phase 5 also adds to existing responses: campaign `counts` gain `delivered, read, undelivered, replied, optedOut`; each recipient gains `delivery: { status, deliveredAt, readAt, errorCode, errorTitle } | null` and `repliedAt`. Each recipient also has `lastReply: { text, at } | null`, the contact's latest reply, cleared 90 days after it.

## Usage & billing endpoints (implemented)

All amounts are in `currency` (INR) major units and exclude GST unless named `…WithGst`. `estimated…` values come from rate cards; `actual` and `metaReported` come from Meta's pricing analytics. Neither is an invoice. Every endpoint is scoped to the caller's business: another business's campaign returns `404`.

| Method | Path                            | Role   | Query                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------ | ------------------------------- | ------ | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/billing/overview`             | member | `?months=3\|6\|12` (default 6) | `{ currency, timezone, months, gstRateBps \| null, monthly: [{ month, byCategory, estimated, chargedMessages, metaReported \| null }], totals: { estimated, gst, estimatedWithGst, chargedMessages, pendingMessages, pendingUpTo, metaReported }, categories, campaigns (top 20), actualsSources: [{ accountId, displayPhoneNumber, supported, syncedAt, error }], rateCards }`. Months in the business timezone, by delivery time |
| GET    | `/billing/export`               | member | `?months=`                     | CSV campaign cost report: one row per campaign with charges in the period (estimated, estimated GST, total, Meta-reported, reconciled count). First line says it is an estimate. Audit `billing.export`                                                                                                                                                                                                                            |
| GET    | `/billing/campaigns/:id`        | member | –                              | `{ campaign, currency, gstRateBps, messages: { sent, delivered, read, failed }, lines: [{ category, version, rate, charged, free, notCharged, pending, simulated, estimated, actual, reconciled }], totals: { estimated, gst, estimatedWithGst, chargedMessages, pendingMessages, pendingUpTo, unpricedMessages, actual, actualGst, reconciledMessages, variance }, actualsSource }`                                               |
| GET    | `/billing/campaigns/:id/export` | member | –                              | CSV, one row per message: campaign, message and recipient ids, category, charge status, recipient country, pricing version, rate, currency, estimated cost and GST, Meta-reported cost, sent/delivered/reconciled times. No phone numbers or names. Audit `billing.campaign_export`                                                                                                                                                |
| POST   | `/billing/sync`                 | admin  | –                              | `202 { queued }`: fetch Meta's figures now for the business's direct Meta numbers (otherwise every 6 hours). 3 per minute. Audit `billing.sync_requested`                                                                                                                                                                                                                                                                          |

Every `CampaignDto` (list and detail) also has `cost: { currency, estimated, chargedMessages, pendingMessages, actual | null, reconciledMessages }`. `estimatedCostPaise` is still the pre-send estimate, now priced from rate cards by each contact's country.

## Audit log endpoints (implemented)

| Method | Path                 | Role  | Query                                       | Response                                                                                                  |
| ------ | -------------------- | ----- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| GET    | `/audit-logs`        | admin | `?area&userId&from&to&page&pageSize` (≤100) | `Paginated<{ id, action, createdAt, user, entityType, entityId, metadata, ip, userAgent }>`, newest first |
| GET    | `/audit-logs/export` | admin | `?area&userId&from&to`                      | CSV of the filtered entries (5/min). The export is itself audited (`audit_log.export`)                    |

`area` is an action prefix (`auth`, `contact`, `campaign`, … see `AUDIT_AREAS`). `from` (inclusive) and `to` (exclusive) are ISO timestamps with an offset. Only the caller's business is visible; actions recorded without a business (failed sign-in, sign-out, password reset) are not listed. Entries are kept for 365 days.

### Plans (Cashfree)

Reachu's own plans, separate from Meta's message charges. Prices and limits live in `@wa/shared` `PLANS`.

| Method   | Path                           | Role   | Description                                                                                                                                                                                                         |
| -------- | ------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET      | `/billing/plan`                | member | `{ plan, limits, usage, subscription, paymentsMode }`. While a checkout is unfinished, re-reads the subscription from Cashfree                                                                                      |
| POST     | `/billing/subscription`        | owner  | `{ plan: growth \| business }` → `{ sessionId, mode }` for Cashfree's JS checkout (5/min). Needs the business phone; `409` while a paid plan is live or a cancelled one is still paid for                           |
| POST     | `/billing/subscription/cancel` | owner  | Cancels at Cashfree now. The plan lasts until `currentPeriodEnd` if a monthly charge succeeded, otherwise Starter applies at once (5/min). A customer cancelling from their bank or UPI app is treated the same way |
| GET/POST | `/billing/subscription/return` | public | Cashfree's `return_url`: `303` to `/plan`, so a cross-site form POST becomes a GET that carries the session cookie. Reads nothing from the request                                                                  |
| POST     | `/webhooks/cashfree`           | public | Verifies `x-webhook-signature` (Base64 HMAC-SHA256 of `x-webhook-timestamp` + raw body, keyed with `CASHFREE_CLIENT_SECRET`), then re-reads the subscription from Cashfree; `403` if the signature is wrong         |

Limits are enforced when a contact is added (`403`), an import runs (rows past the limit are skipped and listed) and a WhatsApp number is connected or reconnected (`403`; simulated numbers are free).

### Later: settings & billing

| Method    | Path                                 | Description |
| --------- | ------------------------------------ | ----------- |
| GET/PATCH | `/users/me/notification-preferences` |             |
