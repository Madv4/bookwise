# BookWise repository instructions

## HARD CONSTRAINT: 100% FREE AND SELF-CONTAINED

This project is for my CS engineering resume. The entire system must run **locally with zero cost, zero external accounts, and zero API keys**.

- Use **only free, open-source libraries and services** that run in Docker or on localhost (PostgreSQL, Redis, Mailpit, etc.).
- **Do NOT integrate** any paid or account-gated third-party service: no Stripe, Razorpay, PayPal, Twilio, WhatsApp/Meta API, SendGrid, Resend, Sentry, Google OAuth, AWS/GCP/Azure services, Cloudflare, Vercel-specific features, or paid maps/AI APIs.
- Anything that would normally need such a service must be built as a **self-contained simulation or an in-repo implementation** behind a clean interface (see the Simulated Payment Gateway in section 8.7), and the README must state honestly that it is simulated.
- Everything must work after: clone, `docker compose up`, migrate, seed, run. Nothing may require signing up anywhere.

## 1. PRODUCT SUMMARY

**BookWise** is a multi-tenant SaaS for small service businesses (clinics, salons, tutors, physiotherapists) that currently manage bookings on WhatsApp and paper. Each business signs up as a **tenant**, configures services, staff and working hours, and gets a **public booking page**. Customers book slots online and receive email reminders. The business sees analytics and invoices, and subscribes to BookWise plans through a simulated billing system.

Default currency INR and timezone Asia/Kolkata, both configurable per tenant.

### Roles (per tenant)

| Role                       | Capabilities                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ADMIN** (business owner) | Everything in their tenant: staff, services, pricing, hours, holidays, all appointments, analytics, exports, billing, API keys and webhooks        |
| **STAFF**                  | View and manage only **their own** calendar and appointments; mark completed / no-show; add private notes; cannot see revenue analytics or billing |
| **CUSTOMER**               | Book, view, reschedule, and cancel **their own** appointments; view own invoices                                                                   |

A user may belong to multiple tenants with different roles (Membership model). A platform-level super admin is out of scope.

## 2. TECH STACK (fixed, all free and open source)

- **Monorepo:** pnpm workspaces + Turborepo
  - `apps/web`: Next.js (App Router) + TypeScript + Tailwind CSS + shadcn/ui + Recharts + TanStack Query + react-hook-form + Zod
  - `apps/api`: Node.js + Express + tRPC (tRPC at `/trpc`; plain Express routes only for webhooks, file downloads, health, and the public REST API)
  - `apps/worker`: BullMQ worker process (reminders, emails, webhook delivery, simulated gateway events, subscription expiry)
  - `packages/shared`: Zod schemas, types, constants, date/time utilities
  - `packages/db`: Prisma schema, migrations, seed, tenant-scoped Prisma client extension
- **Database:** PostgreSQL 16 + Prisma (raw SQL migrations allowed for constraints Prisma can't express)
- **Auth:** NextAuth.js (Auth.js v5) with **Credentials (email + password)** only, JWT sessions. No Google/OAuth. Also support passwordless "magic link" login by email (delivered to Mailpit locally).
- **Queue/Cache:** BullMQ + Redis (also for rate limiting and short-lived caches)
- **Email:** Nodemailer over SMTP, with **Mailpit** (Docker) as the local SMTP server and inbox UI. No external email provider.
- **Payments:** a **Simulated Payment Gateway** built inside this repo (section 8.7). No real payment provider.
- **PDF:** `pdfkit`. **CSV:** `fast-csv` or similar.
- **Testing:** Vitest (unit + integration against a real Postgres via docker-compose test service or Testcontainers), Supertest, fast-check, Playwright (2 to 3 critical e2e flows)
- **Tooling:** ESLint, Prettier, Husky + lint-staged, commitlint, GitHub Actions CI (free tier is fine; workflow file only)
- **Logging:** pino (structured JSON) with request IDs
- **Deployment:** Docker only. Provide Dockerfiles for web, api, and worker, a `docker-compose.yml` for dev, and a `docker-compose.prod.yml` that runs the entire stack on a single machine. No cloud-specific code. (`docs/DEPLOYMENT.md` may mention optional free-tier hosts in one paragraph, but nothing may depend on them.)

## 3. ARCHITECTURE RULES

### 3.1 Multi-tenancy

- **Shared database, shared schema.** Every tenant-owned table has a non-null `tenantId` and an index starting with `tenantId`.
- Implement a **Prisma client extension** (`getTenantDb(tenantId)`) that injects `tenantId` into every `where`, `create`, `update`, `delete`, and `upsert`. Route handlers and services receive only this scoped client. The raw client is allowed only in auth, webhooks, and workers, each with an explanatory comment.
- Tenant is resolved from the authenticated membership (dashboards) or the `slug` in the public booking URL (public endpoints).
- Write an **automated tenant-isolation test harness**: two tenants with overlapping data; iterate over **all** tRPC procedures and REST routes and prove cross-tenant IDs return 404/403. The harness enumerates procedures automatically so new ones can't be forgotten.

### 3.2 API design

- tRPC routers by domain: `auth`, `tenant`, `staff`, `service`, `availability`, `appointment`, `customer`, `analytics`, `billing`, `apiKey`, `webhookEndpoint`, `invoice`.
- Middleware chain: `requestId → logger → rateLimit → authenticate → resolveTenant → requireRole(...) → requireFeature(plan limit) → handler`.
- Every procedure has Zod input and output schemas. Use `superjson`.
- **Cursor-based pagination** on all lists; filtering and sorting on appointments and customers.
- Express routes: `GET /health`, `GET /ready`, `POST /webhooks/billing` (raw body, signature verified, idempotent), `GET /invoices/:id/pdf`, `GET /exports/appointments.csv`, `GET /exports/revenue.csv`, `GET /exports/revenue.pdf` (auth + tenant scoped, streamed), and `/v1/*` API-key REST API (8.9).

### 3.3 Errors

- Typed hierarchy `AppError(code, httpStatus, message, details?)` with `ValidationError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError` (e.g. `SLOT_TAKEN`), `PlanLimitError`, `RateLimitError`.
- Consistent REST shape: `{ "error": { "code", "message", "details", "requestId" } }`. Map to tRPC codes.
- Never leak stack traces or Prisma errors; log them with the request ID.
- Web app: global error boundary, toast on mutation errors, friendly empty/loading states on every page.

### 3.4 Time handling

- Store all timestamps in **UTC** (`timestamptz`). Each tenant has an IANA `timezone`. Convert at the edges only (`date-fns-tz` or Luxon in `packages/shared`).
- Working hours are stored as local wall-clock times per weekday and converted to UTC per date with **correct DST handling**. Test with a DST zone (`Europe/London`, `America/New_York`) even though the default zone has none.

## 13. DEFINITION OF DONE

- [ ] A clean clone runs end-to-end with the section 11 commands, with **no external accounts or keys**, and seeded demo logins work (document admin, staff, and customer credentials in the README).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass with zero errors; CI is green.
- [ ] The concurrency test proves no double-booking, and a bypass test proves the DB exclusion constraint works.
- [ ] The tenant-isolation harness covers every procedure and route and passes.
- [ ] Role × action policy tests pass; staff and customers demonstrably cannot access others' data through direct API calls.
- [ ] Reminders are scheduled, rescheduled, and removed correctly (fake clock or short-delay integration test).
- [ ] The simulated gateway webhook flow is idempotent and signature-verified (tested), including replay and out-of-order events.
- [ ] Plan limits are enforced server-side (FREE: 1 staff, 50 appointments/month, API disabled).
- [ ] Analytics numbers match a hand-calculated fixture in a test.
- [ ] No secrets in the repo; `.env.example` is complete and works locally.
- [ ] `README.md` includes: what it is, screenshot/GIF placeholders, features, architecture diagram, ERD, tech stack with the **why** behind each choice, how to run and test, API overview, an honest note on what is simulated, and a **"Key engineering decisions"** section covering: double-booking prevention (exclusion constraint + advisory lock), tenant isolation (Prisma extension + test harness), why a queue for reminders (delayed jobs, retries, idempotent job IDs), webhook idempotency and signature verification, UTC storage + DST handling, and the caching strategy with invalidation rules.
- [ ] `docs/DECISIONS.md` lists every non-trivial assumption made.
