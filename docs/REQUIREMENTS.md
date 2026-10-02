# MASTER PROMPT: BookWise, a Multi-Tenant Appointment & Billing SaaS

You are a senior full-stack engineer. Build the complete project described below inside this repository, working phase by phase. Do not skip phases, do not leave TODOs or stubs in core logic, and do not ask me questions: where something is ambiguous, choose the most reasonable option, write the decision into `docs/DECISIONS.md`, and continue.

## HARD CONSTRAINT: 100% FREE AND SELF-CONTAINED

This project is for my CS engineering resume. The entire system must run **locally with zero cost, zero external accounts, and zero API keys**.

- Use **only free, open-source libraries and services** that run in Docker or on localhost (PostgreSQL, Redis, Mailpit, etc.).
- **Do NOT integrate** any paid or account-gated third-party service: no Stripe, Razorpay, PayPal, Twilio, WhatsApp/Meta API, SendGrid, Resend, Sentry, Google OAuth, AWS/GCP/Azure services, Cloudflare, Vercel-specific features, or paid maps/AI APIs.
- Anything that would normally need such a service must be built as a **self-contained simulation or an in-repo implementation** behind a clean interface (see the Simulated Payment Gateway in section 8.7), and the README must state honestly that it is simulated.
- Everything must work after: clone, `docker compose up`, migrate, seed, run. Nothing may require signing up anywhere.

---

## 0. WORKING RULES (read first)

1. **First action:** create `AGENTS.md` at the repo root containing sections 1, 2, 3, and 13 of this prompt plus the hard constraint above. Re-read it before every phase.
2. Work in the **phases in section 12**. After each phase: run lint, typecheck, and tests; fix everything; then commit with a conventional commit message (`feat:`, `fix:`, `test:`, `chore:`, `docs:`).
3. **TypeScript strict mode** everywhere. No `any` unless justified in a comment.
4. Validate **all** external input with Zod. Share schemas between web and api via `packages/shared`.
5. No secrets in code. All configuration goes through a validated env module and `.env.example` (all values have working local defaults).
6. Write tests alongside features. The booking engine and tenant isolation need the most thorough tests.
7. Keep business logic in a service layer, out of route handlers. Prefer small, well-named modules.
8. Provide seed data so the app is demoable right after setup.

---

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

---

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

---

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

---

## 4. DATA MODEL (Prisma)

IDs are `cuid()` or `uuid`. All models have `createdAt` and `updatedAt`; soft delete (`deletedAt`) where noted.

- **User**: id, email (unique), name, phone?, passwordHash, emailVerifiedAt?
- **Tenant**: id, name, slug (unique), timezone, currency, businessType, logoUrl? (stored as local upload or data URL; no cloud storage), address?, phone?, bookingLeadTimeMinutes (default 60), maxAdvanceBookingDays (default 60), cancellationWindowHours (default 24), slotIntervalMinutes (default 15), autoConfirm (default true), autoInvoiceOnComplete (default true), deletedAt?
- **Membership**: id, userId, tenantId, role (`ADMIN | STAFF | CUSTOMER`), unique(userId, tenantId), isActive
- **StaffProfile**: id, tenantId, membershipId (unique), displayName, bio?, color, isBookable, canEditOwnHours, deletedAt?
- **Service**: id, tenantId, name, description?, durationMinutes, bufferBeforeMinutes, bufferAfterMinutes, priceMinor (integer paise), currency, isActive, deletedAt?
- **StaffService**: staffProfileId, serviceId, priceOverrideMinor?, durationOverrideMinutes? (composite PK)
- **WorkingHours**: id, tenantId, staffProfileId, weekday (0 to 6), startTime `HH:mm`, endTime `HH:mm` (multiple rows per weekday allowed for split shifts)
- **BreakTime**: id, tenantId, staffProfileId, weekday, startTime, endTime
- **TimeOff**: id, tenantId, staffProfileId? (null = business-wide holiday), startsAt, endsAt, reason?
- **Appointment**: id, tenantId, customerMembershipId?, guestName?, guestEmail?, guestPhone?, staffProfileId, serviceId, startsAt, endsAt, blockStartsAt, blockEndsAt (includes buffers), status (`PENDING | CONFIRMED | COMPLETED | CANCELLED | NO_SHOW`), priceMinor (snapshot), durationMinutes (snapshot), notes?, privateNotes?, cancelledAt?, cancelledBy?, cancellationReason?, rescheduledFromId?, publicToken (unique, for magic links), idempotencyKey? (unique per tenant)
- **Invoice**: id, tenantId, appointmentId (unique), number (sequential per tenant, e.g. `INV-2026-0001`), subtotalMinor, taxMinor, totalMinor, currency, status (`DRAFT | ISSUED | PAID | VOID`), issuedAt, paidAt?, paymentMethod? (`CASH | UPI | CARD | OTHER`, recorded manually by staff/admin)
- **InvoiceCounter**: tenantId, year, lastNumber (locked with `SELECT ... FOR UPDATE`)
- **ReminderLog**: id, tenantId, appointmentId, channel (`EMAIL | IN_APP`), type (`CONFIRMATION | REMINDER_24H | REMINDER_2H | CANCELLATION | RESCHEDULE`), status (`QUEUED | SENT | FAILED | SKIPPED`), jobId, error?, sentAt?
- **Notification** (in-app): id, tenantId, membershipId, title, body, readAt?
- **Plan** (seeded config): key (`FREE | PRO`), name, priceMinor, interval, limits JSON
- **Subscription**: id, tenantId (unique), planKey, status (`TRIALING | ACTIVE | PAST_DUE | CANCELLED | EXPIRED`), gatewaySubscriptionId?, currentPeriodStart, currentPeriodEnd, cancelAtPeriodEnd
- **GatewaySubscription / GatewayPayment / GatewayEvent**: tables owned by the **simulated gateway module** (see 8.7), kept separate from BookWise's own billing tables to mimic a real third party
- **BillingEvent**: id, providerEventId (unique, idempotency), type, payload JSON, processedAt?
- **ApiKey**: id, tenantId, name, prefix, keyHash (SHA-256; plaintext never stored), scopes[], lastUsedAt?, revokedAt?, createdByMembershipId
- **WebhookEndpoint**: id, tenantId, url, secret, events[], isActive
- **WebhookDelivery**: id, tenantId, endpointId, event, payload JSON, status, attempts, lastResponseCode?, nextRetryAt?
- **AuditLog**: id, tenantId, actorMembershipId?, action, entityType, entityId, metadata JSON (role changes, API key actions, plan changes, status changes by staff/admin)
- **UsageCounter**: tenantId, metric (`APPOINTMENTS_CREATED`, `API_REQUESTS`), periodStart, count, unique(tenantId, metric, periodStart)
- **AuthToken**: id, userId, type (`EMAIL_VERIFY | PASSWORD_RESET | MAGIC_LINK | STAFF_INVITE`), tokenHash, tenantId?, payload?, expiresAt, usedAt?

### Required indexes and constraints

- `Appointment(tenantId, startsAt)`, `Appointment(tenantId, staffProfileId, startsAt)`, `Appointment(tenantId, status)`
- **Database-level double-booking prevention** via a raw SQL migration:
  ```sql
  CREATE EXTENSION IF NOT EXISTS btree_gist;
  ALTER TABLE "Appointment" ADD CONSTRAINT appointment_no_overlap
    EXCLUDE USING gist (
      "staffProfileId" WITH =,
      tstzrange("blockStartsAt", "blockEndsAt", '[)') WITH &&
    ) WHERE (status IN ('PENDING','CONFIRMED'));
  ```
  Catch Postgres error `23P01` and convert to `ConflictError("SLOT_TAKEN")`.
- Slug format validated; reserved slugs (`admin`, `api`, `app`, `login`, `b`, ...) rejected.

---

## 5. AUTHENTICATION & AUTHORIZATION

1. **NextAuth in `apps/web`** with Credentials provider (email + password, min 10 chars, argon2id or bcrypt cost 12) plus magic-link login. Email verification and password reset flows via tokens (stored hashed in `AuthToken`, 1-hour expiry, single use, emailed through the queue to Mailpit).
2. **JWT contract.** Customize NextAuth's `jwt` encode/decode so the token is a standard **HS256 JWT signed with `AUTH_SECRET`**, containing `sub` (userId), active `tenantId`, and `role`. The API verifies it with `jose`. Document in `docs/AUTH.md`.
3. **Tenant switcher** for users with multiple memberships (re-issues claims).
4. **Signup flows:**
   - _Business signup:_ creates User + Tenant + ADMIN Membership + FREE Subscription + default working hours, then an onboarding wizard (business details → services → staff → hours → share booking link).
   - _Customer signup/login:_ from a tenant's public page; creates a CUSTOMER Membership for that tenant.
   - _Staff invite:_ admin invites by email; a signed single-use link creates the STAFF membership and StaffProfile.
5. **Authorization:** a central `can(membership, action, resource)` policy module, unit-tested as a role × action matrix. Staff only see appointments with their `staffProfileId`; customers only their own. Never rely on hidden UI for security.
6. **Security:** CSRF protection, secure httpOnly cookies, Redis sliding-window rate limits on login/signup/reset/booking, exponential backoff or lockout after repeated login failures, `helmet`, strict CORS allow-list, body size limits, constant-time comparison for tokens and signatures.

---

## 6. THE BOOKING ENGINE (most important part, build with extreme care)

Implement in `apps/api/src/modules/booking/` as pure, heavily unit-tested functions plus a transactional service.

### 6.1 Availability computation

`getAvailableSlots({ tenantId, serviceId, staffProfileId | "ANY", dateRange })` returns UTC ISO slots grouped by tenant-local date.

1. Load the service (effective duration and buffers, applying StaffService overrides) and eligible staff (active, bookable, assigned to the service).
2. For each staff and date, build **working windows** from `WorkingHours` (split shifts supported), converted to UTC with DST correctness.
3. **Subtract** `BreakTime`, `TimeOff` (staff-specific and business-wide), and existing `PENDING/CONFIRMED` appointments (using `blockStartsAt/blockEndsAt`).
4. Generate candidate starts every `slotIntervalMinutes`; keep those where `[start - bufferBefore, start + duration + bufferAfter)` fits fully in a free window.
5. Apply `bookingLeadTimeMinutes` and `maxAdvanceBookingDays`.
6. For `ANY` staff: return the union of slots; on booking, auto-assign deterministically (least busy that day, then round-robin) and document it.
7. Cache per (tenant, service, staff, date) in Redis for 30 to 60 seconds; **invalidate** on any appointment, hours, break, or time-off change. The DB constraint is the source of truth, so a stale cache can never cause a double-booking.

### 6.2 Creating a booking (concurrency-safe)

In one DB transaction (use `Serializable` or `ReadCommitted` + `pg_advisory_xact_lock(hash(staffProfileId))`; justify the choice in `docs/DECISIONS.md`):

1. Re-validate the slot against availability rules (never trust the client).
2. Insert the appointment (exclusion constraint is the final guard).
3. Snapshot price and duration.
4. Enqueue reminder jobs **after commit** (outbox pattern or after-commit hook) so a rolled-back transaction never produces reminders.
5. Increment `UsageCounter`; enforce plan limit (FREE: 50 appointments/month) with `PlanLimitError`.
6. Enqueue confirmation email; emit `appointment.created` webhook event.

- **Idempotency:** support an `Idempotency-Key` so retries and double-clicks never create duplicates.
- Retry serialization failures (max 3, with jitter).

### 6.3 Reschedule / cancel

- Reschedule re-runs availability validation (excluding the appointment itself) atomically; link with `rescheduledFromId` if implemented as cancel + create.
- Customer cancellation honors `cancellationWindowHours`; admin/staff can override with a reason. Cancelling removes pending reminder jobs.
- Status changes go through a **state machine** (`PENDING → CONFIRMED → COMPLETED | NO_SHOW`; any active → `CANCELLED`); illegal transitions throw `ConflictError`.
- Marking `COMPLETED` auto-generates an invoice when `autoInvoiceOnComplete` is on.

### 6.4 Required engine tests

- Overlaps, back-to-back adjacency, buffers, split shifts, breaks, holidays, lead time, max advance.
- DST transition days (`Europe/London`, `America/New_York`) and `Asia/Kolkata`.
- **Concurrency test:** 20 parallel booking requests for one slot; exactly 1 succeeds, 19 get `SLOT_TAKEN`, no overlapping rows exist.
- A test that inserts overlapping rows **directly via SQL, bypassing the service**, and proves the exclusion constraint rejects them.
- Idempotency-key replay returns the same appointment.
- Reschedule into a taken slot fails and leaves the original untouched.
- Property-based test (fast-check): for any random sequence of bookings, no two active appointments of one staff overlap.

---

## 7. NOTIFICATIONS & BACKGROUND JOBS (BullMQ)

Queues: `notifications`, `reminders`, `webhooks`, `gateway`, `maintenance`.

- On booking: send confirmation immediately; schedule **delayed jobs** for `REMINDER_24H` and `REMINDER_2H` (skip if too close). Job IDs are deterministic (`reminder:{appointmentId}:{type}`) so they can be removed on cancel/reschedule and are idempotent.
- The reminder processor re-checks appointment status at send time (skip if cancelled/completed), writes `ReminderLog`, retries with exponential backoff (max 5 attempts), and moves failures to a dead-letter queue shown on an admin "Notification log" page.
- Channels: **email** (SMTP to Mailpit locally) and **in-app notifications** (bell icon with unread count). Define a `NotificationChannel` interface so more channels could be added later, but implement only these two.
- Email templates: HTML + text, tenant-branded, dates shown in the tenant timezone, with an **`.ics` calendar attachment** and a manage-booking magic link.
- A repeatable job (hourly) expires subscriptions past their period end and downgrades to FREE with a grace period.
- Outgoing webhook delivery job: signs payloads (`X-BookWise-Signature: sha256=HMAC(secret, timestamp + "." + body)`), retries with exponential backoff up to 8 attempts, records every delivery.
- The worker handles `SIGTERM` gracefully (finishes in-flight jobs) and exposes a health check.

---

## 8. FEATURES BY AREA

### 8.1 Public booking page `/b/[slug]`

- Branded page; flow: service → staff (or "Any available") → date and slot (shown in the viewer's timezone, with a clear label of the business timezone) → details (login or guest) → confirm.
- If a slot is taken at submit, show a friendly message and refresh slots.
- Confirmation page and a manage-booking page via magic link (view, reschedule, cancel).
- SEO metadata, mobile-first, accessible (keyboard navigation, ARIA, contrast).

### 8.2 Admin dashboard `/app/...`

- **Calendar** (day/week per staff, color-coded, click to view/edit/create, drag to reschedule through the same validated API, filters), **Services CRUD**, **Staff management** (invite, deactivate, assign services, hours/breaks/time-off), **Holidays**, **Customers** (history, notes), **Appointments table** (filter/sort/search/pagination), **Invoices**, **Settings**, **Team & roles**, **Billing**, **Developers** (API keys, webhooks), **Notification log**, **Audit log**.

### 8.3 Staff view

- "My day" and "My week" showing only their appointments; actions: confirm, complete, no-show, private note. No revenue or billing visibility.

### 8.4 Customer portal

- Upcoming/past appointments, reschedule/cancel (respecting the window), invoice downloads, profile, notifications.

### 8.5 Analytics dashboard (admin only)

Aggregate SQL queries, cached in Redis for 5 minutes and invalidated on relevant writes:

- KPI cards: revenue, appointments, completion rate, **no-show rate**, new vs returning customers, average booking value
- Recharts: revenue over time, appointments by status, **busiest hours heatmap (weekday × hour)**, top services, staff utilization (booked ÷ available time)
- **Custom date-range filter** (today, 7d, 30d, this month, custom) with compare-to-previous-period; day bucketing uses the tenant timezone.

### 8.6 Invoices & exports

- Invoice PDF (business details, sequential number, line items, optional tax, status) downloadable by admin and the owning customer.
- Payment against an invoice is **recorded manually** by staff/admin (cash/UPI/card marked as received). No online payment collection for customer invoices.
- Streamed CSV export of appointments and revenue (respecting filters) and a PDF revenue report.
- Invoice numbers are unique and sequential per tenant under concurrency (`InvoiceCounter` with row lock).

### 8.7 Subscription billing with a SIMULATED PAYMENT GATEWAY

BookWise charges tenants for plans. Because real gateways need accounts and money, build a **fake third-party gateway inside the repo** that behaves like a real one, so the integration architecture is still demonstrated:

- **Plans (seeded, data-driven via `Plan.limits`):**
  - **FREE:** 1 staff, 50 appointments/month, no API access, basic analytics
  - **PRO:** unlimited staff, 1000 appointments/month, API access, webhooks, advanced analytics, CSV/PDF exports, custom branding
  - Enforce everywhere through one `requireFeature` / `assertWithinLimit` helper, server-side.
- **`BillingProvider` interface** (`createSubscription`, `cancelSubscription`, `verifyWebhookSignature`, `parseWebhookEvent`) with one implementation: `SimulatedGatewayProvider`.
- **Simulated gateway module** (`apps/api/src/modules/mock-gateway/`, with its own tables prefixed `Gateway*`):
  1. BookWise calls the provider to create a gateway subscription and receives a `checkoutUrl`.
  2. The web app serves a **fake hosted checkout page** (`/mock-checkout/[id]`) that looks like a payment page and offers test buttons: "Pay successfully", "Simulate card declined", "Simulate cancel". No real card data is ever collected.
  3. On the user's choice, the gateway module creates events (`subscription.activated`, `subscription.charged`, `payment.failed`, `subscription.cancelled`) and **delivers them to `POST /webhooks/billing` through a worker job** with an HMAC signature header, retries, and occasionally duplicated or out-of-order delivery (configurable by env, to exercise idempotency).
  4. The webhook handler verifies the signature on the **raw body** (constant-time compare), stores the event in `BillingEvent` (unique `providerEventId`), applies state changes idempotently, and is safe to replay.
  5. A dev-only "advance time" admin tool triggers renewal, failure, and expiry events for demos and tests.
- **Billing page:** current plan, usage meters (appointments this period, staff count), subscription history, cancel at period end, and downgrade handling (over-limit data becomes read-only, never deleted).
- **Tests:** signature failure returns 401; replayed event is a no-op; out-of-order events don't corrupt state; limits are enforced after downgrade.
- README must state clearly: "Billing uses a simulated gateway; the `BillingProvider` interface is designed so a real gateway (Stripe/Razorpay) could be added without touching business logic."

### 8.8 Usage-based rate limiting

- Per-plan API limits (PRO: 600 req/min per key; FREE: API disabled) via a Redis sliding window. Return `429` with `Retry-After` and `X-RateLimit-*` headers. Count usage in `UsageCounter`.

### 8.9 Public REST API & outgoing webhooks (PRO)

- API keys: created in the dashboard, **shown once**, stored hashed, prefix shown, scoped (`appointments:read`, `appointments:write`, `services:read`, `availability:read`), revocable, `lastUsedAt` tracked.
- `/v1` endpoints: `GET /services`, `GET /availability`, `GET/POST /appointments`, `PATCH /appointments/:id`. OpenAPI 3 spec generated from the Zod schemas and served at `/v1/docs` (Swagger UI or Scalar, bundled locally).
- Webhook endpoint management UI with "send test event", delivery log (status, attempts, retry button). Events: `appointment.created|updated|cancelled|completed`, `subscription.updated`. Include a tiny **local webhook receiver script** (`scripts/webhook-receiver.ts`) for demoing deliveries.

---

## 9. FRONTEND QUALITY BAR

- Tailwind + shadcn/ui, consistent spacing, light and dark mode, clean modern look.
- Every list has loading skeletons, empty states, and error states. Every form has inline Zod validation and submitting states.
- Mobile-first for the public booking page and customer portal; desktop-first, tablet-usable for the admin dashboard.
- TanStack Query with correct cache invalidation after mutations.
- Accessibility: labels, dialog focus management, keyboard-operable calendar and slot picker.
- All user-facing strings centralized (i18n-ready), English only.

---

## 10. NON-FUNCTIONAL REQUIREMENTS

- **Observability:** pino logs with request/tenant/user IDs; `/health` and `/ready` (DB + Redis checks).
- **Performance:** no N+1 queries (verify with query-count assertions on the calendar and appointments list); pagination everywhere; availability p95 < 300 ms on seeded data.
- **Security docs** (`docs/SECURITY.md`): OWASP Top 10 mapping, tenant isolation strategy, secrets handling, rate limits, audit logs, webhook signature verification, `pnpm audit` in CI.
- **Data:** soft delete for tenants/services/staff; customers can "export my data" (JSON) and "delete my account" (anonymize, so invoices stay valid).
- **Migrations:** all schema changes via Prisma migrations; CI verifies no drift.
- **File uploads:** logos stored on local disk volume (or as data URLs) behind a `StorageProvider` interface; no cloud storage.

---

## 11. INFRASTRUCTURE

1. `docker-compose.yml` (dev): postgres, redis, mailpit (SMTP + web UI). The following must work from a clean clone:
   ```
   pnpm install
   cp .env.example .env
   docker compose up -d
   pnpm db:migrate && pnpm db:seed
   pnpm dev
   ```
2. `docker-compose.prod.yml`: web, api, worker, postgres, redis, mailpit, all containerized, with healthchecks and volumes.
3. Multi-stage Dockerfiles for web, api, worker (non-root user, small images).
4. `.github/workflows/ci.yml`: install, lint, typecheck, unit + integration tests (Postgres and Redis service containers), build, `pnpm audit`, Playwright smoke tests.
5. `.env.example` documents every variable and works as-is for local use.

---

## 12. BUILD PHASES (execute in order; commit after each)

**Phase 1: Foundation.** Monorepo, tooling, `packages/shared`, `packages/db` with full Prisma schema + raw SQL constraint migration, env validation, docker-compose, pino, error hierarchy, CI skeleton, `AGENTS.md`.

**Phase 2: Auth, roles, tenancy.** Credentials + magic-link auth, JWT contract, API auth middleware, Membership model, tenant-scoped Prisma extension, `can()` policy matrix, business signup + onboarding shell, staff invites, tenant switcher, rate limiting. **Tests:** policy matrix, tenant-isolation harness v1.

**Phase 3: Core setup domains.** Services CRUD, staff management, working hours / breaks / time-off (UI + API), tenant settings, audit log hooks.

**Phase 4: Booking engine.** All of section 6 with the full test suite (concurrency, DST, property-based, constraint bypass). Then the public booking page, manage-booking magic links, customer portal, admin and staff calendars.

**Phase 5: Queues & notifications.** BullMQ, worker app, confirmation + reminders, `.ics`, in-app notifications, notification log, outgoing webhook delivery, graceful shutdown.

**Phase 6: Analytics, invoices, exports.** Aggregate queries, Redis caching/invalidation, dashboard charts, date-range filter, invoice generation + PDF, CSV/PDF exports.

**Phase 7: Billing & plans.** Plans, usage counters, limit enforcement, the simulated gateway (8.7) with fake checkout page, signed webhooks, idempotent handler, billing page, per-plan rate limiting.

**Phase 8: Developer platform.** API keys, `/v1` REST API, OpenAPI docs, webhook management UI and delivery log, local webhook receiver script.

**Phase 9: Hardening & polish.** Accessibility pass, empty/error/loading audit, N+1 audit, security review against `docs/SECURITY.md`, Playwright e2e (signup → onboarding → booking; double-booking race in the UI; upgrade to PRO via simulated checkout), seed script with realistic demo data (2 tenants, 5 staff, 200+ historical appointments).

**Phase 10: Documentation & deployment.** README, Mermaid architecture diagram and ERD, complete `docs/`, Dockerfiles, `docker-compose.prod.yml` verified.

---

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

---

## 14. FINAL INSTRUCTIONS

Begin now with **Phase 1**. Before writing code, output a short plan of the repository structure (a tree), then implement. At the end of each phase, print: what was built, tests added and their results, decisions recorded, and what the next phase will do. Then continue automatically to the next phase without waiting for confirmation. If you hit a blocker you cannot resolve, record it in `docs/DECISIONS.md`, implement the safest free workaround, and continue.
