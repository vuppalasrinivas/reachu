# Architecture

A multi-tenant WhatsApp marketing SaaS for Indian small businesses. Each **business** is a tenant; users belong to one or more businesses through **business_members** with a role.

## 1. System overview

```
                ┌──────────────────────────┐
 Browser ──────▶│ apps/web (Next.js 16)    │  UI, SSR, route protection (UX only)
                │  /api/* rewrite ─────────┼──┐
                └──────────────────────────┘  │ same-origin → httpOnly cookies
                                              ▼
                ┌──────────────────────────┐        ┌──────────────┐
 Meta webhooks ▶│ apps/api (NestJS)        │──SQL──▶│ PostgreSQL   │
                │  REST /api/v1            │        └──────────────┘
                │  auth, tenancy, CRUD,    │        ┌──────────────┐
                │  enqueue jobs            │──────▶ │ Redis        │
                └──────────────────────────┘ BullMQ └──────┬───────┘
                                                           │
                ┌──────────────────────────┐               │
                │ apps/worker (Node)       │◀──────────────┘
                │  email, campaign sends,  │──HTTPS──▶ Meta WhatsApp Cloud API
                │  template sync, imports  │           (or MockWhatsAppProvider)
                └──────────────────────────┘──────────▶ AWS S3 (uploads, exports)
```

| Component           | Responsibility                                                                                | Never does                                                |
| ------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `apps/web`          | UI, forms (React Hook Form + Zod), calls the API through a same-origin `/api` rewrite         | Hold WhatsApp tokens, talk to Meta, enforce authorization |
| `apps/api`          | Authentication, tenant scoping, validation, persistence, webhook intake, job enqueueing       | Send bulk messages inside an HTTP request                 |
| `apps/worker`       | All slow or rate-limited work: per-recipient sends, retries, template sync, CSV import, email | Accept HTTP traffic                                       |
| `packages/shared`   | Zod schemas, DTO types, enums, phone utilities shared by web/api/worker                       | Import framework code                                     |
| `packages/db`       | Prisma schema, migrations, seed and the generated client, shared by api and worker            | Business logic                                            |
| `packages/whatsapp` | `WhatsAppProvider` (Meta Cloud API, Wati, mock), token encryption, WhatsApp env validation    | Get bundled into the web app                              |

## 2. Monorepo layout

```
whatsapp-saas/
├── apps/
│   ├── web/        Next.js App Router, Tailwind, shadcn/ui-style components
│   ├── api/        NestJS REST API
│   └── worker/     BullMQ processors
├── packages/
│   ├── shared/     @wa/shared: schemas, types, constants, phone utils
│   ├── db/         @wa/db: Prisma schema, migrations, seed, generated client
│   └── whatsapp/   @wa/whatsapp: Cloud API client, mock provider, AES-GCM cipher
├── infrastructure/docker/   Dockerfiles + compose overrides
├── docs/           This documentation
├── docker-compose.yml
└── package.json    npm workspaces root
```

Tooling: npm workspaces, TypeScript strict everywhere, ESLint (flat config) + Prettier at the root.

The Prisma schema and migrations live in `packages/db` (`@wa/db`), which the api and the worker both import, so there is one schema and one migration history. It moved there in Phase 2, when the worker started writing contacts.

**Validation:** request bodies are validated with the same Zod schemas the frontend forms use (`@wa/shared`), applied by a `ZodValidationPipe` in Nest. The DTO types are inferred from those schemas, so the client and server can't drift. This replaces the usual class-validator DTOs.

## 3. Multi-tenancy

**Model:** shared database, shared schema, `business_id` column on every tenant-owned table.

Enforcement layers:

1. **Token:** the access JWT carries `sub` (user id), `bid` (active business id) and `role`. It is issued only after a `business_members` row is verified.
2. **Guard:** `JwtAuthGuard` is global. Routes opt out with `@Public()`. `RolesGuard` checks `@Roles(...)`.
3. **Service contract:** every tenant-scoped service method takes `businessId` as its first argument, and every Prisma query includes `where: { businessId }`. Controllers get `businessId` only from `@CurrentUser()`, never from the request body or path.
4. **Composite uniqueness:** tenant-owned unique keys include `business_id` (e.g. `(business_id, phone_e164)` on contacts), so a cross-tenant id can never collide or leak through a constraint error.
5. **Tests:** e2e tests assert that business A cannot read or modify business B's records.

Possible later hardening: PostgreSQL Row-Level Security with `SET app.business_id` per transaction. It is deferred because it complicates Prisma connection pooling. The service contract above is the primary control.

## 4. Authentication

| Item             | Choice                                                                                                                                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password hashing | Argon2id (`argon2` package, default params ≥ OWASP minimum)                                                                                                                                                                       |
| Access token     | JWT HS256, 15 min, httpOnly `wa_access` cookie (also accepted as `Authorization: Bearer`)                                                                                                                                         |
| Refresh token    | Opaque 256-bit random value, 30 days, httpOnly `wa_refresh` cookie scoped to `/api/v1/auth`. Stored as a SHA-256 hash in `user_sessions` and rotated on every refresh. Reuse of a rotated token revokes the whole session family. |
| Cookies          | `HttpOnly`, `SameSite=Lax`, `Secure` in production. The browser talks to the API same-origin through the Next.js rewrite, so no cross-site cookies are needed.                                                                    |
| CSRF             | SameSite=Lax plus JSON-only bodies plus a strict CORS origin allow-list                                                                                                                                                           |
| Password reset   | Single-use random token, SHA-256 hash stored, 30 min expiry. The response is identical whether or not the email exists. All sessions are revoked after a reset.                                                                   |
| Rate limiting    | `@nestjs/throttler` globally (100 req/min/IP) and stricter on auth routes (5–10/min)                                                                                                                                              |

Trade-off: access tokens are stateless for 15 minutes, so removing a member takes effect at their next refresh, up to 15 minutes later. Refresh re-checks the membership and the session.

## 5. WhatsApp provider abstraction (Phase 3+)

```ts
interface WhatsAppProvider {
  sendTemplate(input: SendTemplateInput): Promise<{ providerMessageId: string }>;
  listTemplates(account: AccountCredentials): Promise<ProviderTemplate[]>;
}
// Webhooks are Meta's format whatever the account: standalone helpers in @wa/whatsapp
verifyMetaSignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean;
parseMetaWebhook(body: unknown): WebhookEvent[]; // one event per status or inbound message
```

- `MetaCloudProvider`: Graph API `v2x.0` over HTTPS.
- `MockWhatsAppProvider`: used when `WHATSAPP_PROVIDER=mock`. It produces `mock_` prefixed message ids. After a simulated send, the worker queues delayed `simulate` jobs (`simulatedStatusEvents`): sent after 1 s, delivered after 3 s, read after 8 s for numbers ending in an even digit; numbers ending `1111` are accepted then fail with 131049. Each event is stored in `webhook_events` and applied by the same code as a real webhook. Messages are stored with `is_simulated = true`, and the UI shows a "Simulated" badge on them.
- The API refuses to start with `WHATSAPP_PROVIDER=mock` when `NODE_ENV=production`.

Access tokens are encrypted at rest with AES-256-GCM (`ENCRYPTION_KEY`, 32 bytes, key-versioned ciphertext `v1:iv:tag:data`). They are decrypted only in the worker and API service layers and are never serialized into a response DTO.

## 6. Background processing

Queues (BullMQ on Redis):

| Queue               | Job                                                                                                                                                                                                 | Concurrency / limits                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `email`             | transactional email (reset password)                                                                                                                                                                | 5                                                                                                  |
| `campaign-dispatch` | `dispatch`: expand audience → `campaign_recipients` + send jobs; `resume`: re-queue waiting recipients; `sweep` (every 30 s): start due scheduled campaigns                                         | 2; job id `dispatch-{campaignId}`, 5 attempts                                                      |
| `message-send`      | send one template message                                                                                                                                                                           | 10; global limiter 20/s; job id `send-{recipientId}-{suffix}`, 5 attempts with exponential backoff |
| `template-sync`     | mirror the WABA's templates into `message_templates`                                                                                                                                                | 2; deduplicated per account; token errors flag the account, outages retry                          |
| `contact-import`    | normalise, validate and insert staged rows in chunks of 500                                                                                                                                         | 2, job id `import-{id}`, 3 attempts                                                                |
| `webhook-process`   | `process`: apply one stored webhook event; `simulate`: store and apply a simulated status; `sweep` (every 60 s): re-queue events unprocessed after 2 minutes, delete processed events after 30 days | 10; job id `wh-{eventId}`, 8 attempts with exponential backoff (5 s → about 10 minutes in all)     |

Contact import: the API parses the upload (CSV/XLSX, 5 MB, content checked by magic bytes) and stores the rows in `contact_imports`. The user maps columns and declares consent, then commit enqueues `contact-import`. No file reaches S3 and the rows are deleted after processing (see DATABASE.md). The worker reports invalid numbers, invalid emails and in-file duplicates per row.

### Campaign pipeline

```
API  start ──▶ status queued ──▶ campaign-dispatch "dispatch"
API  schedule ─▶ status scheduled ──(sweep, every 30 s, when due)──▶ "dispatch"
worker dispatch: claim (queued|scheduled → sending), re-check account/template,
                 insert ALL recipients (eligible → queued, others → skipped + reason),
                 recount, then add one message-send job per queued recipient
worker send:     re-check consent + suppression → claim (queued → submitting)
                 → provider.sendTemplate → submitted + messages row (one transaction)
                 → last one marks the campaign completed
```

- **Never from HTTP:** the API only changes status and enqueues. Every WhatsApp call happens in `message-send`.
- **Consent:** the audience query (`@wa/db` `audienceBreakdown` / `audiencePage`) is shared by validation and dispatch. Suppressed → `suppressed`, opted out → `opted_out`, not opted in → `no_consent`, otherwise eligible. The send job checks again immediately before calling WhatsApp, so an opt-out recorded mid-campaign still wins. A contact whose number changed since dispatch is skipped (consent belongs to a number).
- **Idempotency:** recipients are unique per (campaign, contact), so a retried dispatch adds no duplicates, and counters are recomputed from the rows. All recipients are inserted before any send is queued, so a fast send cannot see an empty queue and complete the campaign early. The send job moves the recipient `queued → submitting` with a guarded `updateMany`; a duplicate job finds nothing to claim. A job that finds its recipient already `submitting` is the retry of an attempt that crashed mid-send: it marks the recipient failed (`interrupted`) instead of risking a duplicate message.
- **Errors:** temporary errors (network, 5xx, 429, throttling codes) put the recipient back to `queued` and the job retries with backoff; the last attempt fails the recipient. Token errors and account/template errors (368, 131031, 131042, 132001, 132015, 132016) **pause the whole campaign** with a reason; a token error also marks the number `token_expired`. Other errors (e.g. 131026 undeliverable) fail only that recipient. After the final attempt of an unexpected failure (e.g. database outage), the recipient is marked failed.
- **Pause / resume / cancel:** each send checks the campaign status first. Paused: the job ends and the recipient stays `queued`; resume enqueues a `resume` job that re-adds those recipients under fresh job ids. Cancelled: the API moves waiting recipients to `cancelled` in the same transaction. Messages WhatsApp already accepted cannot be recalled.
- **Scheduling:** there is no delayed job per campaign. The repeating `sweep` picks up due `scheduled` campaigns (and `queued` campaigns whose dispatch never started for 2 minutes, e.g. Redis was unavailable), so a lost Redis job cannot strand a campaign. Precision is about 30 seconds.
- **Rate limit:** one global limiter (20 sends/s across all workers). Meta allows about 80/s per number by default; per-number limiting is left for Phase 6 load testing.

## 7. Webhooks, delivery status & analytics

```
Meta ──POST /webhooks/whatsapp──▶ API: verify HMAC(raw body) → parse → tenant by phone_number_id
                                       → webhook_events (dedupe_key unique) → webhook-process jobs → 200
worker (simulated sends) ──"simulate" job──▶ same table, same processor
worker process: lock event → status: rank check, timestamps, campaign counters
                           → message: reply attribution, STOP → opt-out
                           → processed_at (one transaction)
```

- **Intake:** `GET` answers Meta's subscription check with `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (constant-time compare; the echoed challenge must be a plain token). `POST` verifies `X-Hub-Signature-256`, the HMAC-SHA256 of the **raw** request body with `WHATSAPP_APP_SECRET`. The app keeps the raw body (`rawBody: true`), because re-serialised JSON would not match. Both are required in production with the Meta provider, and an unconfigured secret rejects every POST. The endpoint is public and not throttled; the 1 MB JSON limit and the cheap HMAC check bound the cost.
- **Tenant resolution:** each event's `phone_number_id` must belong to a direct Meta account on the platform, which gives the `business_id`. Events for other numbers are dropped. The processor scopes every lookup by that business, so a message id from another tenant is never touched.
- **Store, then process:** events are inserted before Meta gets its `200`. Meta's retries and duplicates hit the `dedupe_key` unique index and are skipped. If Redis is down the API still answers `200`; the 60-second sweep queues anything unprocessed after 2 minutes.
- **Status ranks:** submitted 1 < sent 2 < failed 3 < delivered 4 < read 5. An event changes `status` only if it raises the rank, so late, repeated and out-of-order webhooks are harmless. `failed` sits below `delivered`: a phone can still receive a message first reported as failed, and that later report wins. Timestamps keep the earliest time reported per stage (`LEAST`), and a later stage fills the earlier ones.
- **Counters:** campaign `delivered/read/undelivered` follow each message's current status. The processor applies the difference between the old and new status in the same transaction, so a failed message that is later delivered moves from undelivered to delivered.
- **Status before the message row:** a status can arrive before the send transaction commits. The processor throws, so BullMQ retries. After 10 minutes it records the event as processed with an error.
- **Inbound messages:** a reply counts against the latest campaign message the contact received in the last 7 days (`replied_at`, first reply only). A whole-message opt-out keyword (STOP, UNSUBSCRIBE, CANCEL, END, QUIT, OPT OUT, STOP ALL, STOP PROMOTIONS; case and punctuation ignored) adds the number to the suppression list, marks the contact opted out with a consent record, counts it on the campaign and writes an audit row. This works even for numbers that are not contacts. Later sends skip the number at the pre-send check. A whole-message START (UNSTOP, SUBSCRIBE, RESUME, OPT IN) undoes it: the keyword's suppression entry is removed (one the business added stays), the consent that STOP withdrew is restored with a consent record unless the business recorded a newer one, and an audit row is written. A STOP or START older than an already applied opposite keyword is ignored. The latest reply's text (or `[image]` etc. for media) is shown on that campaign recipient (`last_reply_text`, `last_reply_at`; an older webhook never replaces a newer reply) and cleared by the sweep 90 days after the reply. Every customer message is also filed in the shared inbox (`conversations`, `inbound_messages`; one conversation per WhatsApp number and phone, contact or not), where the team reads it next to the campaign messages that contact received.
- **Analytics:** messages are grouped by the calendar day, in the business timezone, on which they were accepted. They are then counted by current status, so "delivered %" always compares like with like. "Sent" (accepted) is never shown as delivered. The overview and campaign report come from `messages`, `campaign_recipients` and campaign counters, always filtered by `business_id`.
- **Not covered:** Wati accounts (Wati's webhook format is not documented for this use, and it returns no WhatsApp message id), template status webhooks (`message_template_status_update`), START to re-subscribe, and an inbox for replies.

## 7a. Usage & billing (cost tracking)

```
send succeeds ──▶ message_charges (pending; rate card in effect for the recipient's country)
status webhook ─▶ delivered/read → charged (or free if billable: false) │ failed → not_charged
billing-sync (every 6 h, or "Fetch from Meta now") ──▶ Meta pricing_analytics (35 days)
               ──▶ billing_actuals (replace window) ──▶ reconcile actual_cost where counts match
```

- **Everything is an estimate.** Rates come from `rate_cards`: Meta's published price per delivered template message, per recipient country and category, effective from a date. The UI, API field names and CSV exports say "estimated" or "Meta-reported". Nothing is presented as an invoice.
- **When Meta charges.** Meta charges a template message when it is delivered, not when it is sent. So a charge stays `pending` until a delivery report arrives. Delivered or read makes it `charged`, unless the webhook's `pricing.billable` is `false` (`free`). Failed makes it `not_charged`. Simulated numbers make it `simulated`, which costs nothing. Meta's `pricing.category` replaces the template's category, and with it the rate. The charge is updated in the webhook transaction, only when the message status advances, so each change is applied once.
- **Rate cards are platform data.** They are append-only and never edited once charges reference them. A new card is added when Meta changes prices; the first one is seeded by migration. Each charge stores its rate card (the pricing version), its rate and its currency, so old campaigns keep the price that applied when they were sent.
- **Pre-send estimate.** The campaign validator prices the eligible audience by each contact's country with the cards in effect now. Contacts in countries without a card are left out, with a warning.
- **GST** is 18%, shown separately for businesses registered in India (`businesses.country_code = IN`). It is an estimate; Meta's invoice states the tax actually levied.
- **Meta's figures and reconciliation.** For direct Meta numbers only, the worker reads `pricing_analytics` (daily, by category, pricing type and country) and Meta's billing currency. It replaces the stored figures for the last 35 days and reconciles them. For each Meta period (Meta's own day boundaries), category and country, Meta's `regular` volume must equal the number of messages we estimate as charged. When it does, each of those messages gets `actual_cost = cost ÷ volume`. Anything else is left unreconciled, not guessed. Only INR figures are compared. Meta's monthly totals cover every message on the number, including ones sent outside Reachu. Errors, such as test accounts not supporting the API, are stored on the account and shown on the billing page.
- **Tenant isolation.** Every billing query filters by `business_id`. Exports hold ids only (no phone numbers or names) and are audit-logged. Charges survive contact erasure: the message and recipient links are set to NULL.
- **Not covered:** volume-tier discounts (utility and authentication above Meta's monthly thresholds), BSP fees (Wati), authentication-international and marketing-lite rates, and Meta invoices themselves.

## 8. Configuration

All configuration comes from environment variables, validated at boot with Zod (`apps/api/src/config/env.ts`). The app fails fast on missing or invalid values. See `.env.example`.

Production guards: the process refuses to start if `JWT_SECRET` is shorter than 32 characters, if the mock provider or console mail transport is configured, or if `ENCRYPTION_KEY` is missing.

## 9. Observability

- Structured JSON logs (Nest logger in prod, pretty in dev). A request id is propagated via the `x-request-id` header.
- `GET /api/v1/health` (DB plus Redis checks) for load balancers.
- `audit_logs` for security-relevant actions: login, failed login, password reset, business update, member change, WhatsApp connect/disconnect, campaign start/cancel.

## 10. Deployment target (Phase 6)

Containers for api, worker and web (e.g. AWS ECS Fargate or Render), managed PostgreSQL (RDS), managed Redis (ElastiCache/Upstash), S3, and secrets in AWS Secrets Manager. Migrations run as a one-off `prisma migrate deploy` task before the rollout.
