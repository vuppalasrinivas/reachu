# Development roadmap & task list

Each phase ends with: tests green, lint and typecheck clean, docs updated, and a regression check of earlier phases.

## Phase 1: Foundation, auth, business management ✅

- [x] Architecture, DB, API, integration docs
- [x] npm-workspaces monorepo, strict TS, ESLint + Prettier
- [x] Docker Compose: postgres, redis, api, worker, web
- [x] `@wa/shared`: auth and business Zod schemas, enums, types
- [x] API: env validation, Prisma module, global exception filter, request id, helmet, CORS, throttling
- [x] Prisma schema plus migration: users, businesses, business_members, user_sessions, password_reset_tokens, audit_logs
- [x] Auth: register (user + business + owner in one transaction), login, refresh rotation with reuse detection, logout, forgot/reset password, me
- [x] Guards: global JWT guard, `@Public`, `@Roles`, `@CurrentUser`
- [x] Business: get/update current, list members
- [x] Audit log service
- [x] Worker: BullMQ `email` queue with console transport (production guard)
- [x] Web: auth pages (login, register, forgot, reset), protected app shell with sidebar, placeholder pages, toast notifications
- [x] Seed: demo business and owner
- [x] Tests: shared schema unit tests, API unit and e2e (incl. tenant isolation), web component test

### Phase 1 review notes

Verification: typecheck, ESLint and Prettier are clean. There are 67 automated tests (shared 16, API unit 25, API e2e 12 against real Postgres, worker 5, web 9), and a manual smoke test of the full stack through the Next.js proxy passed.

Decisions worth knowing:

- **NestJS 12 is ESM-only.** The API compiles to CommonJS with `module: nodenext` (TS 6 models Node 22+ `require(esm)`), the same setup as the official Nest 12 starter. Jest runs with `--experimental-vm-modules`.
- **BullMQ 6** needs `ioredis` installed explicitly (it is an optional peer).
- **Seed** runs with `tsx`, because Prisma 7's generated client uses `.js` import suffixes that `ts-node` can't resolve.
- **Registry:** `.npmrc` pins the public npm registry so installs don't depend on a company proxy.

Known limitations, carried into later phases:

- The throttler store is in-memory (per instance). Move it to Redis before running several API replicas (phase 6).
- Access tokens are stateless for 15 min, so a logout or role change takes effect at the next refresh.
- No email verification, team invites or business switcher UI yet. The schema supports multiple businesses per user.
- The web app sends basic security headers, including HSTS. A strict CSP is pending (phase 6).
- Docker images are single-stage-runtime and not size-optimised (phase 6).

## Phase 2: Dashboard & contacts ✅

- [x] `packages/db` (`@wa/db`): Prisma schema, migrations and seed moved out of `apps/api` so the worker shares one client
- [x] Prisma: contacts, contact_consents, suppression_list, contact_groups, contact_group_members, contact_imports
- [x] Phone utility in shared (`libphonenumber-js`, default region IN), tested for +91, 10-digit, 0-prefixed, spreadsheet scientific notation and international numbers
- [x] Contacts CRUD, search (name, email, phone digits) and filters (consent, group); streamed CSV export with formula-injection escaping
- [x] Import: upload CSV/XLSX → preview with suggested column mapping → mapping and consent declaration → commit → `contact-import` worker job → per-row results. Detects duplicates within the file and against the DB (skip or update)
- [x] Consent: status, source, proof, who and when, required on manual add and import, never implied. Append-only history and record-consent UI
- [x] Suppression list (opt-out list) that overrides consent and survives contact deletion
- [x] Contact groups with membership management from the contacts table
- [x] Dashboard summary endpoint and page: consent breakdown, getting-started checklist, WhatsApp placeholder
- [x] Settings: profile and change password (signs out other sessions)
- [x] Audit log for every contact, consent, import, export, group, suppression and profile change
- [x] Hard block on suppressed and non-opted-in numbers at send time (done in Phase 4)

### Phase 2 review notes

Verification: typecheck, ESLint and Prettier are clean, and `npm run build` (including the Next.js production build) passes. There are 161 automated tests: shared 52, API unit 48, API e2e 32, worker unit 9, worker integration 8 (both against real Postgres) and web 12. The Docker Compose stack was rebuilt from the updated Dockerfile (migrations and seed run from `packages/db`) and smoke-tested at http://localhost:3000, including an import processed by the containerised worker. A live smoke test also ran through the Next.js proxy with local api, worker and web: register, add a contact, opt-in without proof rejected, CSV import with invalid and duplicate rows, dashboard and export.

Decisions worth knowing:

- **No S3/MinIO for imports.** Files are capped at 5 MB / 50,000 rows. The API parses them once and stages the rows as JSON in `contact_imports`, and the worker deletes them when it finishes. This means one less service to run and no stored copies of customer files. S3 is still planned for template media (Phase 3) and large exports.
- **Hard delete instead of soft delete** for contacts. Erasure is immediate, which is simpler for DPDP requests. The opt-out is kept in `suppression_list` so a re-import can't message the person again.
- **Removing a number from the suppression list doesn't opt the person back in.** Fresh consent has to be recorded.
- **A phone number change resets consent** to `unknown`, because consent belongs to the number, not the record.
- **Duplicate policy `update`** merges fields and can upgrade `unknown → opted_in` when the user declared consent. It never overrides an opt-out.
- **Contacts are managed by any member role.** Role restrictions can be added per route with `@Roles` when product decides.
- **Upload size is 5 MB** rather than the originally planned 10 MB. That's plenty for 50,000 rows, and it keeps in-memory parsing safe.

Known limitations, carried into later phases:

- **XLSX parsing loads the workbook in memory in the API process.** The 5 MB upload cap and row/column limits apply, but a crafted, highly-compressed `.xlsx` could still use a lot of memory. Phase 6 should move XLSX parsing to the worker with a streaming reader, or add a decompressed-size check.
- Search uses `ILIKE`. Add a `pg_trgm` index when a business exceeds ~100K contacts.
- Consent proof is free text. File evidence (e.g. a photo of a signed register) needs S3 (Phase 3+).
- No undo for a completed import, and no bulk delete yet. Contacts are deleted one at a time.

## Phase 3: WhatsApp Cloud API & templates ✅

- [x] `whatsapp_accounts` and `message_templates` tables
- [x] `@wa/whatsapp` (server-only): AES-256-GCM token cipher, `WhatsAppProvider` interface, `MetaCloudProvider` (Graph API v26.0, configurable), `MockWhatsAppProvider`, shared env validation
- [x] Connect with an access token: checks the token, reads the number, confirms it belongs to the WABA, and stores the token encrypted. A number already connected to another business is refused
- [x] Embedded Signup: Facebook SDK popup on the web, code exchange, app subscription and number registration on the API (shown only when configured)
- [x] Connection status, check connection, disconnect (wipes the token). Graph code 190 is mapped to `token_expired`, and the UI warns when a token expires within 7 days
- [x] `template-sync` worker job (deduplicated per account). Template list with filters, and a detail page with live preview and sample values
- [x] Template helpers in `@wa/shared` (`extractVariables`, `renderTemplate`) for positional and named parameters, header/body/button namespaces. Phase 4 sending will reuse them
- [x] "Simulated" badge on accounts, templates, template detail and the dashboard; demo-mode banner. The mock provider is refused in production
- [x] Dashboard shows the WhatsApp status and number of approved templates. Audit log covers connect, verify, sync and disconnect

- [x] Wati as a second connection option: `WatiProvider` (Wati API V3) and _Connect with Wati_ (Base URL + API key, stored encrypted). Each account records its provider (`meta` / `mock` / `wati`), and the API and worker pick the right client per account

### Phase 3 review notes

Verification: typecheck, ESLint and Prettier are clean, and `npm run build` passes. There are 224 automated tests (251 after the Wati addition: shared 78, whatsapp 21, API 50, worker 16, web 21; API e2e 50, worker integration 15):

- Unit: shared 64, whatsapp 16, API 50, worker 16, web 19 (165 total).
- Integration against real Postgres: API e2e 45 and worker 14 (59 total).

The Docker stack was rebuilt and smoke-tested at http://localhost:3000 in demo mode. The smoke test connected a number, the worker synced 6 templates in about a second, and the templates pages, dashboard, connection check and disconnect all worked. It also confirmed that the token is stored only as ciphertext, appears in no response or log, and is wiped on disconnect.

Decisions worth knowing:

- **A separate `@wa/whatsapp` package** holds the Graph client and the cipher, so `node:crypto` and the tokens never get near the web bundle. Template rendering is browser-safe and lives in `@wa/shared`.
- **No preview endpoint.** The browser renders previews with the same `renderTemplate()` the sender will use, so preview and real messages can't drift apart.
- **Variables are keyed by where they appear** (`header.1`, `body.1`, `button.0.1`), because WhatsApp numbers placeholders separately in each component.
- **Templates removed in Meta are marked `deleted`, not removed**, so future campaigns keep their reference. Unknown Meta statuses map to `disabled` (not sendable). Unknown categories map to `marketing` (strictest consent rules).
- **Outages don't flag accounts.** A network error or Meta 5xx returns `502` on verify and retries the sync job. Only token errors (`token_expired`) and other permanent errors (`error`) change the status.
- **Roles:** connect, verify and disconnect need admin. Viewing and syncing templates is open to any member.
- **Default `WHATSAPP_GRAPH_VERSION` is v26.0,** the current release when written. It's set by env, so upgrades need no code change.

- **Wati support uses Wati's V3 API, and only from `*.wati.io`.** The Base URL is user-supplied, so the host is checked against Wati's domain to prevent SSRF. One account per Wati workspace (its default channel). Wati templates are converted to Meta's component shape, so preview and (in Phase 4) sending share one path.

Known limitations, carried into later phases:

- **The real Meta API was not exercised.** `MetaCloudProvider` is tested against mocked HTTP responses shaped like Meta's documentation, but no test has called Meta itself. When first connecting a real test number, check the requested phone-number fields (`messaging_limit_tier`, `platform_type`) and the template fields (`parameter_format`, `rejected_reason`). If Meta rejects one, connect or sync fails with Meta's message.
- **Wati was exercised only partly.** A real call with a fake key confirmed that the V3 channels path exists and returns 401. Responses with a valid key, and the template conversion, are tested against Wati's documented examples only. Wati doesn't document button `type` or template `status` values, so unknown values fall back safely (quick reply / not sendable).
- **Embedded Signup is implemented but untested end to end.** It needs a Meta app approved as a Tech Provider.
- **Until then, businesses connect with their own Meta app** (App ID and secret on the manual connection), and Reachu takes that app's webhooks on a per-number URL. Not yet tried end to end with a real second business.
- **No periodic template sync.** Templates refresh on connect and on demand. Phase 5 webhooks (`message_template_status_update`) will push status changes.
- **Templates are created in WhatsApp Manager, not in the app.** Media headers show a placeholder; media upload comes with campaigns (Phase 4, S3).
- **Disconnect deletes the token but doesn't unsubscribe the app from the WABA at Meta.**
- **A number stays tied to the first business that connected it**, even after disconnect. Moving it needs support.
- **No key-rotation tooling yet.** The `v1:` prefix leaves room for it.

## Phase 4: Campaigns & message processing ✅

- [x] Tables: `campaigns`, `campaign_recipients`, `messages` (migration `campaigns`)
- [x] `sendTemplate` on every provider: Meta Cloud API (`POST /{phone_number_id}/messages`), Wati V3 (`messageTemplates/send`), and the simulator (numbers ending `0000` fail as undeliverable)
- [x] Campaign wizard: message (approved template) → audience (all contacts or groups) → personalise (contact field with fallback, or fixed text; header media link) with live preview → review (eligible count, skip reasons, messaging limit, cost estimate) → send now with confirmation, or schedule
- [x] Validation service shared by validate, start and schedule. The audience query in `@wa/db` is shared with the worker so validation and dispatch apply the same consent rule
- [x] Dispatch job: claim, re-check the account and template, insert all recipients in batches of 1,000 with a skip reason, recount, then enqueue per-recipient sends
- [x] Send job: consent and suppression re-checked just before sending, guarded `queued → submitting` claim, global rate limit (20/s), retry with backoff for temporary errors, campaign pause on token/account/template errors, per-recipient failure otherwise, no re-send after a crash mid-send
- [x] Pause, resume, cancel, duplicate; schedule via a 30-second sweep (also recovers dispatches that never started)
- [x] Campaigns list, scheduled campaigns, campaign detail with live progress and per-recipient results; dashboard shows campaigns and message counts
- [x] Roles: members prepare drafts and can pause; admins start, schedule, resume and cancel. Lifecycle actions are audited

### Phase 4 review notes

Verification: typecheck, ESLint and Prettier are clean, and `npm run build` passes. There are 305 automated tests:

- Unit: shared 93, whatsapp 31, API 50, worker 16, web 26 (216 total).
- Integration against real Postgres: API e2e 62 (12 new for campaigns) and worker 27 (12 new for dispatch, send and sweep).

The Docker stack was rebuilt and smoke-tested at http://localhost:3000 in demo mode. A campaign to 4 contacts (2 opted in, 1 opted in with a number ending `0000`, 1 without consent) finished in about a second: 2 accepted, 1 failed with 131026, 1 skipped (`no_consent`). The dashboard showed the campaign and the counts, and all campaign pages returned 200. A scheduled campaign was started by the worker's sweep within 5 seconds of its time passing. No access token appeared in the logs.

A real bug was caught by the e2e tests: a PATCH that changed only the name reset the variable mapping, because the update schema inherited the create schema's default. The update schema now has no defaults.

Decisions worth knowing:

- **Opt-in is required for every campaign**, marketing or utility. Meta's policy requires opt-in for any business-initiated message, and it keeps one rule for the business to understand.
- **Audience is "all contacts" or groups**, not hand-picked contacts. Groups already cover selection from the contacts table. The audience is frozen at dispatch: contacts added to a group later are not included, and contacts who opt out later are skipped at send time.
- **Scheduling uses a sweep instead of one delayed job per campaign.** One mechanism, nothing to cancel in Redis, and it survives Redis losing jobs. Precision is about 30 seconds.
- **A recipient found mid-send after a crash is failed, not retried.** Whether WhatsApp received it is unknown; a missed message is better than a duplicate marketing message.
- **Account- and template-wide errors pause the campaign** instead of failing every remaining recipient. The reason is shown, and an admin resumes after fixing it.
- **Header media is a public https link** that WhatsApp downloads. Upload to S3 can come later. Wati uses the media approved with the template.
- **Counters live on the campaign**, so erasing a contact (which deletes their recipient rows and messages) does not change reported totals.
- **Cost estimate** uses Meta's approximate India rates per category; Wati's own charges are not included. (Superseded by rate cards; see Usage & billing.)

Known limitations, carried into later phases:

- ~~**"Accepted" is not "delivered".**~~ Resolved in Phase 5: delivery, read and failure-after-acceptance now come from webhooks.
- **Wati sending is untested against the live API.** It follows Wati's V3 documentation. The parameter name for `{{1}}`, the phone format and the sandbox's recipient rules need a first real send to confirm. Wati returns no WhatsApp message id, so Phase 5 status matching for Wati will need Wati's webhooks.
- **Meta sending was tested against documented responses only**, like the rest of `MetaCloudProvider`.
- **One global rate limit (20/s).** Per-number limits and fairness between businesses need the Phase 6 load test.
- **The messaging-limit check counts messages, not unique people,** in the last 24 hours, so it is conservative.
- **Pausing stops new sends only.** Up to the worker's concurrency (10) messages already being sent finish.

## Phase 5: Webhooks, status & analytics ✅

- [x] `GET/POST /webhooks/whatsapp`: verify token handshake; HMAC-SHA256 check of the raw body with the app secret (raw body kept by Nest); public, not throttled. App secret and verify token required in production with Meta
- [x] `webhook_events` table (migration `webhooks`): one row per status or inbound message, unique dedupe key, tenant resolved from `phone_number_id`; queued to `webhook-process`. A 60-second sweep re-queues events whose job was lost and deletes processed events after 30 days
- [x] Status ranks (submitted < sent < failed < delivered < read). Out-of-order, late and duplicate events are harmless. Earliest timestamps are kept; campaign counters (delivered, read, undelivered) are adjusted in the same transaction. A status for a message not yet stored retries for 10 minutes
- [x] Inbound messages: first reply within 7 days counted per campaign; STOP / UNSUBSCRIBE / CANCEL / END / QUIT / OPT OUT / STOP ALL / STOP PROMOTIONS (whole message) → suppression list, contact opted out with consent evidence, campaign opt-out count, audit row
- [x] Latest reply text shown on the campaign's recipient row (migration `recipient_reply_text`); cleared 90 days after the reply
- [x] Simulated numbers report sent → delivered → read (or not delivered for numbers ending `1111`) through delayed jobs that use the same store-and-process path
- [x] `GET /analytics/overview?days=7|30|90` (totals, daily series in the business timezone, top campaigns) and `GET /analytics/campaigns/:id` (skip reasons, failures by code and stage, approximate charge for delivered messages)
- [x] Analytics page (KPI tiles, daily stacked delivery chart with tooltip and table view, top campaigns); campaign page shows delivered/read/replies/opt-outs, a delivery funnel, failure reasons and per-recipient delivery status; dashboard "Failed" now includes undelivered messages

### Phase 5 review notes

Verification: typecheck, ESLint and Prettier are clean, and `npm run build` passes. There are 335 automated tests:

- Unit: shared 95, whatsapp 37, API 51, worker 16, web 29 (228 total).
- Integration against real Postgres: API e2e 70 (8 new for webhooks and analytics) and worker 37 (10 new for status ranks, replies, STOP, simulation and sweep).

The Docker stack was rebuilt and smoke-tested in demo mode with a new simulated business. A campaign to 4 opted-in contacts finished at once. Within 20 seconds the reports had arrived: 1 read, 1 delivered, 1 not delivered (131049, number ending `1111`) and 1 refused at send (131026). The campaign counts, campaign report (approx. ₹1.57 for 2 delivered), analytics overview and dashboard all agreed.

Architecture review:

- **The webhook path never trusts input.** It checks the signature before parsing, resolves the tenant from the receiving number (not the payload's business data), and scopes every update by that business. A message id from another tenant is never touched; there is an e2e test for this.
- **Exactly-once effects come from the database, not the queue.** The event row lock plus `processed_at` in the same transaction makes duplicate jobs, sweep re-queues and Meta retries safe. The message row lock serialises concurrent statuses for one message.
- **Rates compare like with like.** Analytics groups by the day a message was accepted and counts its current status. Delivery % is never "delivered today ÷ sent today".
- **Charts are plain HTML/CSS** (no chart library). The palette was checked with the dataviz validator: colour-blind separation passes; two hues are under 3:1 contrast on white, so every chart has a legend and a table view. The app has no dark theme yet.

### Known limitations

- **Wati: no delivery reports or STOP handling.** Wati webhooks use their own format and Wati sends return no WhatsApp message id. Opt-outs for Wati numbers must be recorded in the app.
- **No START / re-subscribe keyword.** Re-consent is recorded by the business (contact consent + removing the suppression entry).
- **No inbox.** Replies are counted, not shown. Inbound text is kept only in `webhook_events` for up to 30 days after processing.
- **Replies are attributed only to known contacts,** and only to the latest campaign message in the past 7 days.
- **Template status webhooks (`message_template_status_update`) are not handled;** templates still refresh on connect or on demand.
- **The webhook endpoint is not throttled** (Meta bursts). Edge rate limiting and a body-size alarm belong in Phase 6.
- **Meta's developer test account can't list its templates.** Admins add them by hand (name and language must match Meta exactly). A hand-added template that doesn't exist in Meta fails at the first send and pauses the campaign.
- **Analytics reads live tables.** Fine at this scale; daily roll-ups may be needed after the Phase 6 load test.

## Usage & billing (campaign cost tracking) ✅

- [x] `rate_cards` (effective-dated, per recipient country, append-only; seeded with Meta's India INR card from 1 Oct 2026), `message_charges` (one per campaign message: campaign, message, recipient, category, rate, currency, pricing version, estimated and actual cost) and `billing_actuals` (migration `billing`, with a backfill of existing messages)
- [x] Charge created at send (`pending`). Delivery makes it `charged`, or `free` when Meta says `billable: false`; failure makes it `not_charged`; simulated numbers are never charged. Meta's pricing category replaces the template's
- [x] Pre-send estimate priced from rate cards by each contact's country
- [x] Meta `pricing_analytics` fetched every 6 hours (and on demand by admins) for direct Meta numbers. Reconciled per Meta period, category and country only when counts match exactly
- [x] API: cost summary on every campaign; `GET /billing/campaigns/:id`; `GET /billing/overview`; CSV exports (per campaign, per period); `POST /billing/sync`. All scoped by business and audit-logged where data leaves
- [x] Web: Cost column on Campaigns; campaign cost page (`/campaigns/:id/cost`); Usage & Billing page (monthly spend chart by category with table view, by category, by campaign, Meta's figures, rates in effect). GST 18% shown separately for Indian businesses. Every money view says it is an estimate, not an invoice

### Usage & billing review notes

- **Honest by construction.** Amounts are named `estimated…` or `actual`/`metaReported` all the way from the database to the CSV header. The estimate notice is on every page that shows money, and each export's first line says it is not an invoice.
- **No guessing in reconciliation.** A message gets a Meta-reported cost only when Meta's count for that period, category and country equals ours. Partial matches stay estimates.
- **Unverified against live Meta data.** The pricing analytics client and reconciliation are tested against Meta's documented response shape. The connected developer test account has not been tried, and may refuse the call (shown on the billing page).
- **Assumptions to confirm:** GST at 18% on Meta's charges for Indian businesses (ask the accountant); Meta's analytics attribute cost to the delivery time (if not, matches fail and stay estimates, and do not mislead); the seeded rate card is from Meta's pricing page as of Dec 2026.

## Production readiness (P0 gaps)

- [x] Email verification: single-use emailed link (48 h, hashed, latest only), `POST /auth/verify-email`, `POST /auth/resend-verification`, banner with resend in the app, campaign start and schedule refused (403) until verified. Existing users marked verified by the migration
- [x] Consent per message category: contacts carry marketing and utility consent separately; consent records list the categories they cover; campaigns check the category matching the template (authentication templates stay blocked). Opting out of every category suppresses the number; any STOP keyword still withdraws both. Existing opt-ins were migrated as covering both
- [x] Create templates in the app: builder with live preview (text or media header, numbered variables with examples, footer, quick reply / website / call buttons), `POST /templates` sends it to Meta for review (media samples via the Resumable Upload API) and stores it as pending. Sync records Meta's decision, looking templates up by id where the listing leaves them out, including accounts that can't list templates. Wati numbers keep creating templates in Wati
- [x] Delete templates in bulk: select on the Templates page, confirm, and they are deleted in Meta (one language version each) and marked deleted here. Hand-added ones, and those of Wati or disconnected numbers, are only removed from Reachu. Templates used by campaigns that may still send are kept and reported
- [x] Audit log viewer: `GET /audit-logs` and `/audit-logs/export` (admins and owners, filters by area, person and dates), admin-only page with readable action names, CSV export (itself audited), 1-year retention enforced by a daily worker prune

## Phase 6: Hardening & deployment

1. Security review: OWASP ASVS L2 checklist, dependency audit, secret scanning
2. Load test send pipeline (k6) at 10K recipients
3. Observability: structured logs, error tracking (Sentry), BullMQ dashboard (admin-only)
4. CI: lint, typecheck, test, build, docker images
5. IaC and deployment (ECS/Render), migrations step, backups, runbooks
6. Billing (Cashfree subscriptions) and subscription settings: plans, limits, checkout, webhook and cancel done; verify in Cashfree's sandbox before going live

## Before launch: outside approvals (start now, they take weeks)

- [ ] Meta business verification and Tech Provider status, so customers can connect with Embedded Signup
- [ ] Cashfree KYC, settlement bank account and production keys; then test webhooks on app.reachu.online in sandbox (signature key and format are still unverified)
- [ ] Amazon SES production access (sending is limited to verified addresses until then)
- [ ] Privacy policy, terms and refund policy reviewed by a lawyer; business address on the website (payment gateways ask for it)
- [ ] Rotate the SES SMTP password (it was shared in chat during setup)

## Phase 7: Team & notifications (month 1)

- [x] Team invites: owners and admins invite by email with a role; accept link (single-use, expiring); change role; remove member; audit-logged (`/team`, migration `team_invites`)
- [x] Email notifications to owners and admins: campaign finished, paused or could not start; template approved or rejected; payment failed; plan cancelled (with its end date)
- [x] Handle Meta's `message_template_status_update` webhook so template decisions arrive without a manual sync
- [x] In-app notifications: the same notices, with a bell and unread count, read state per person, kept 90 days (migration `notifications`)
- [ ] Notification preferences (opt out of some emails), and a reminder a few days before a cancelled plan ends
- [ ] Switching between businesses, so one login can belong to several (invites currently refuse an email that has another business)
- [x] START keyword: re-subscribe after STOP, recorded as consent evidence (START, UNSTOP, SUBSCRIBE, RESUME, OPT IN; never lifts an opt-out the business added)

## Phase 8: Shared inbox (months 2–3)

- [x] Store inbound messages as conversations per WhatsApp number and phone (beyond the 30-day `webhook_events` window), contacts or not; filled from the last 30 days of webhook events on deploy; erased with the contact or by an admin
- [x] Inbox page: conversation list (search, unread filter, menu badge), message thread with the campaign messages sent to the contact, contact consent and "Add to contacts" beside it
- [x] Reply as free-form text inside the 24-hour customer service window; template message outside it (approved, consent checked, charged like a campaign message; never to opted-out numbers; who sent it is shown)
- [ ] Assign conversations to team members; open, pending and closed states
- [ ] Media in and out (images, documents), stored in S3

## Phase 9: Automation & growth tools (month 3)

- [ ] Keyword auto-replies and a welcome message for first-time contacts
- [ ] Simple reply flows (buttons → next message)
- [ ] Drip campaigns: a sequence of templates on a schedule after a contact joins a group
- [ ] Opt-in tools that record consent automatically: website WhatsApp button, QR code, opt-in link (wa.me with a keyword)
- [ ] Click tracking for button links (short links with per-campaign counts)
- [ ] Segments by attributes and tags; follow-up audiences (read but no reply, clicked, did not click)
- [ ] Upload header images and documents to S3 instead of pasting a public link

## Phase 10: Integrations & API (month 4)

- [ ] Shopify: order confirmation and shipping updates, abandoned-cart reminders, customers synced as contacts
- [ ] WooCommerce: the same events through its webhooks
- [ ] Google Sheets: import and keep contacts in sync
- [ ] Public API with per-business API keys (send a template, add a contact) and outgoing webhooks (delivery, reply, opt-out)

## Phase 11: Running the business (month 5)

- [x] Server & AWS page (`/platform`, `PLATFORM_ADMIN_EMAILS` only): Free plan credits and end date, estimated AWS charges, free tier use, backup bucket size, disk and memory; collected hourly on the server from free AWS APIs
- [ ] Platform admin console (Reachu staff only): businesses, plans, usage, payments, suspend or unsuspend (extend `/platform`)
- [ ] GST invoices for Reachu plans, emailed after each payment; decide on a free trial
- [ ] DPDP Act: account and business deletion, data export, named grievance contact, consent notice in sign-up
- [x] Real privacy policy, terms and contact pages (replace the placeholders); business details go in `apps/web/src/lib/site.ts`
- [ ] Hindi UI (and other languages if customers ask)
- [ ] Several businesses per user in the UI (the schema already supports it)

## Phase 12: Launch hardening (month 6)

- [x] Run lint, typecheck and tests in GitHub Actions before images are built (a failing test stops the deploy)
- [x] Uptime alerts: a scheduled GitHub Action checks the API, app and website every 10 minutes
- [ ] Error tracking (Sentry free tier; needs an account and DSN)
- [x] Restore a backup from S3 into a scratch database, and write down the steps (`restore-check.sh`)
- [x] Dependency audit (high findings fixed via npm `overrides`; the remaining moderate `glob` one is in exceljs's xlsx writer, which we never call), Dependabot alerts, security-fix PRs and weekly grouped updates (tests run on every PR), secret scanning with push protection, git history checked for leaked keys, HSTS on the web app
- [ ] Security review (OWASP ASVS L2)
- [ ] Load test the send pipeline at 10,000 recipients; add analytics roll-ups if needed
- [ ] Rate-limit the webhook endpoints at the edge; move throttling to Redis before running several API instances
- [ ] Beta with a few businesses, then switch Cashfree, Meta and SES to live

## Later

- WhatsApp Flows (forms inside chat), product catalogue messages, payments inside WhatsApp
- Click-to-WhatsApp ads attribution
- Mobile app or installable web app
- AI help writing templates and replies

## Open questions for product

- Can a user belong to several businesses in the UI from day one, or is it one business per user at first? (The schema supports many; the UI uses the first.)
- Pricing plans: example prices (Starter free, Growth ₹999, Business ₹2,999 a month) are in `packages/shared/src/plans.ts`; confirm them, and whether they include GST. Message costs stay with Meta.
- Hindi and regional-language UI requirements.
