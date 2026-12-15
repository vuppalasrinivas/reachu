# Reachu: WhatsApp Marketing SaaS

A multi-tenant platform that lets Indian small businesses (shops, coaching centres, real-estate agents, local services) run **consent-based** WhatsApp campaigns through the **official Meta WhatsApp Cloud API**.

> **Status: Phase 5 of 6 complete.** Authentication and multi-tenancy, contacts and consent, WhatsApp connection (Meta, Wati, demo), campaigns, and delivery webhooks with analytics are done. Phase 6 (hardening and deployment) is next. See [docs/ROADMAP.md](docs/ROADMAP.md).

| Doc                                          | What's inside                                               |
| -------------------------------------------- | ----------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, tenancy model, auth design, queues, webhooks    |
| [docs/DATABASE.md](docs/DATABASE.md)         | Full schema (all phases), indexes, transactions, DPDP notes |
| [docs/API.md](docs/API.md)                   | REST conventions, implemented and planned endpoints         |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | Meta Cloud API setup, Embedded Signup, compliance, packages |
| [docs/ROADMAP.md](docs/ROADMAP.md)           | Phase plan and task checklist                               |

## Stack

Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · shadcn/ui-style components · React Hook Form + Zod · NestJS 12 · Prisma 7 · PostgreSQL 16 · Redis 7 · BullMQ · Docker Compose · TypeScript (strict) · npm workspaces

```
apps/web      Next.js frontend (port 3000), proxies /api/* to the API
apps/api      NestJS REST API (port 4000)
apps/worker   BullMQ job processor (email, contact imports, template sync, campaign dispatch and sends)
packages/shared  Zod schemas, DTO types, enums and phone utils used by all three apps
packages/db      Prisma schema, migrations, seed and client (@wa/db), used by api and worker
packages/whatsapp  Cloud API client, mock provider, token encryption (@wa/whatsapp), server-only
infrastructure/docker  Dockerfile and Postgres init script
```

## Quick start (hot-reload development)

Prerequisites: Node 22+ (24 recommended, see `.nvmrc`) and Docker Desktop.

```bash
cp .env.example .env              # then set ENCRYPTION_KEY: openssl rand -base64 32
npm install
docker compose up -d postgres redis
npm run build:shared              # build @wa/shared, @wa/db, @wa/whatsapp once
npm run db:migrate                # apply migrations to the dev database
npm run db:seed                   # demo business + users

# in three terminals
npm run dev:api                   # http://localhost:4000/api/v1/health
npm run dev:worker
npm run dev:web                   # http://localhost:3000
```

Log in with **owner@demo.local / Demo@12345** (owner) or **staff@demo.local / Demo@12345** (admin).

**Forgot password in development:** the worker prints the email, including the reset link, to its terminal under a `[DEV EMAIL – not actually sent]` banner.

## Run everything in Docker (demo mode)

```bash
docker compose --profile app up --build
```

This builds the api, worker and web images, runs migrations plus the seed in a one-off `migrate` container, and serves the app at http://localhost:3000. The stack runs with `NODE_ENV=development`, so it is not a production configuration.

## Scripts (repo root)

| Command                           | What it does                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| `npm run build`                   | Build shared, db, api, worker, web                                                       |
| `npm run typecheck`               | `tsc --noEmit` in every workspace                                                        |
| `npm run lint` / `npm run format` | ESLint / Prettier                                                                        |
| `npm test`                        | Unit tests: shared (Vitest), api (Jest), worker (Vitest), web (Vitest + Testing Library) |
| `npm run test:e2e`                | API e2e and worker integration tests against `whatsapp_saas_test` (needs Postgres)       |
| `npm run db:migrate`              | `prisma migrate dev` in `packages/db` (create and apply migrations)                      |
| `npm run db:deploy`               | `prisma migrate deploy` (CI and production)                                              |
| `npm run db:seed`                 | Seed demo data (refuses when `NODE_ENV=production`)                                      |

## Configuration

All configuration is in environment variables. They are validated at startup and the process exits on bad config. See [.env.example](.env.example). Production guards:

- The API refuses to start with a `JWT_SECRET` shorter than 32 characters, or one that still starts with `change-me`.
- The worker refuses `MAIL_TRANSPORT=console` in production. Set `MAIL_TRANSPORT=smtp` and `SMTP_URL`.
- Cookies are `Secure` by default when `NODE_ENV=production`.
- With `WHATSAPP_PROVIDER=meta` in production, `WHATSAPP_APP_SECRET` (webhook signatures) and `WHATSAPP_WEBHOOK_VERIFY_TOKEN` are required.

## Security model (phases 1–5)

- Argon2id password hashing. Login runs the hash check even for unknown emails, so response timing does not reveal which emails have accounts.
- 15-minute JWT access token plus a 30-day rotating refresh token, both in httpOnly SameSite=Lax cookies. Reuse of a rotated refresh token revokes the session.
- The tenant (business) always comes from the token, never from request input. Roles are `owner > admin > member`.
- Throttling: 100 requests/min/IP globally, 5–10/min on auth endpoints. Helmet headers, a strict CORS origin, a 1 MB JSON body limit, and request ids.
- Audit log for register, login (and failed login), logout, password reset, and business update.
- **Consent:** a phone number never implies consent. Contacts start as `unknown`. Opt-in needs a source plus an explicit confirmation, and every change is kept in an append-only history. The suppression list overrides everything, and deleting a contact keeps their opt-out.
- **Uploads:** CSV/XLSX only, max 5 MB and 50,000 rows. The file type is checked from its bytes, not its name. Imports run in the worker, never in the HTTP request. Parsed rows are deleted after processing.
- **WhatsApp tokens:** encrypted with AES-256-GCM (`ENCRYPTION_KEY`) before they are stored. They are decrypted only in the api and worker, never returned by any endpoint, never logged, and sent to Meta only in the `Authorization` header. Disconnecting deletes the token. Embedded Signup codes are exchanged on the server.
- **WhatsApp roles:** only owners and admins can connect, check or disconnect numbers.
- **Campaigns:** only contacts with recorded opt-in who are not on the opt-out list are messaged, whatever the template category. This is checked when validating, at dispatch, and again right before each send. Messages are sent only by the worker (one job per recipient, rate-limited), never from an HTTP request. Starting needs an explicit confirmation and the admin role; any member can prepare drafts and pause. Start, schedule, pause, resume and cancel are audited.
- **Webhooks:** the only public write endpoint. Every POST must carry Meta's HMAC-SHA256 signature over the exact raw body (constant-time check); unsigned or wrongly signed calls get `403` and nothing is stored. Events are tied to a business through the receiving number and applied in the worker, scoped to that business. Duplicates and replays are dropped by a unique dedupe key.
- **Opt-out by reply:** STOP, UNSUBSCRIBE and similar replies add the number to the opt-out list and record the withdrawal as consent evidence, at once. Later sends skip the number.
- **CSV export:** values that spreadsheets would run as formulas are escaped. Every export is audited.
- Audit log also covers contact create/update/delete, consent changes, export, imports, groups, the suppression list, profile and password changes.

## WhatsApp setup

By default (`WHATSAPP_PROVIDER=mock`) the app runs in **demo mode**. WhatsApp is simulated: on **WhatsApp Accounts**, click _Connect a demo number_ → _Use demo values_ and sample templates sync in a few seconds. Simulated numbers carry a "Simulated" badge and never reach WhatsApp; Wati connections stay real even in demo mode. The mock provider is refused when `NODE_ENV=production`.

To use the real Cloud API with Meta's free test number:

1. Follow [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) to create a Meta app with the WhatsApp product.
2. Set `WHATSAPP_PROVIDER=meta` (and `WHATSAPP_APP_ID` / `WHATSAPP_APP_SECRET` to enable token expiry checks), then restart the api and worker.
3. On **WhatsApp Accounts**, choose _Connect with access token_ and paste the WABA ID, phone number ID and token from WhatsApp → API Setup.

Embedded Signup (one-click onboarding for customers) also needs `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID`, and Meta must approve the app as a Tech Provider.

**Wati:** a business with a Wati workspace can choose _Connect with Wati_ instead and paste the Base URL and API key from Wati → Developers. No server configuration is needed, and it works in demo mode too (Wati accounts are real, not simulated). See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md#wati-optional-bsp-connection).

## Campaigns

**Campaigns → New campaign** walks through four steps: pick an approved template, choose the audience (all contacts or groups), fill each template variable from a contact field (with a fallback) or fixed text, then review. The review shows how many people will receive it, who is skipped and why, the messaging-limit check and an approximate cost. An admin can then send now (after a confirmation) or schedule it. The campaign page shows live progress and per-recipient results, and offers pause, resume, cancel and duplicate.

In demo mode the simulated number "sends" instantly; numbers ending in `0000` fail like an undeliverable number, so you can see failure handling. "Accepted by WhatsApp" means WhatsApp received the message. It counts as **delivered** only when WhatsApp's delivery report arrives.

## Usage & billing

**Usage & Billing** (sidebar) and each campaign's **Cost** page show what messages are estimated to cost, from Meta's published rate cards (`rate_cards` table). Meta charges only for delivered messages. GST (18%) is shown separately for businesses in India. For numbers connected directly to Meta, Meta's own figures are fetched every 6 hours and matched with the estimates. Everything is labelled as an estimate: Meta's invoice is the bill. When Meta changes prices, add a new row to `rate_cards` (see `docs/INTEGRATIONS.md`).

## Public homepage

`/` is the public homepage for reachu.online (`apps/web/src/app/(marketing)`, components in `apps/web/src/components/marketing`). Signed-out visitors see it; signed-in users are sent to `/dashboard` by the proxy. Copy lives in `components/marketing/content.ts` and must only describe what the product does: no prices, customer counts or unbuilt features. The dashboard preview is an illustration with sample data. The contact address and social links are in `apps/web/src/lib/site.ts`. `/privacy` and `/terms` are placeholders until reviewed legal text is ready.

## Delivery reports & analytics

Direct Meta numbers report sent, delivered, read and failed through the webhook (`/api/v1/webhooks/whatsapp`; set-up in [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md#webhooks-phase-5)). Replies are counted per campaign, and STOP-style replies opt the person out. The campaign page shows a delivery funnel, failure reasons and an approximate charge. **Analytics** shows 7/30/90-day totals, a daily delivery chart and the top campaigns.

Demo numbers simulate the reports through the same pipeline: sent after 1 s, delivered after 3 s, read after 8 s for numbers ending in an even digit, and numbers ending `1111` are reported as not delivered. Wati campaigns show "accepted" only, because Wati doesn't report delivery to this app yet.
