# BookWise

A local, multi-tenant appointment and billing SaaS for service businesses. **Implementation in progress; not yet an end-to-end application.** See docs/DECISIONS.md for verification status.

## Local infrastructure

Requires Node.js 22+, pnpm 11.19.0 and Docker Compose.

```sh
pnpm install
cp .env.example .env
docker compose up -d
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Mailpit's local inbox is at http://localhost:8025. No external accounts or API keys are needed. Development credentials and signing keys are only suitable for localhost.

## Testing against local services

`pnpm test` runs unit tests only and prints a warning that database tests were not run.
With PostgreSQL and Redis already running on localhost, run:

```sh
pnpm test:db
```

This loads `.env` and runs `vitest.integration.config.ts`, including the real database isolation, booking contention, exclusion-constraint, and payment retry tests. It does not start Docker or any services. The existing schema migrations must already be applied. Tests create unique fixture tenants and clean up their own records; use a development/test database.

The script uses `--configLoader runner` to avoid Windows sandbox restrictions in Vitest's default config bundler. The equivalent command is `pnpm exec dotenv -e .env -- vitest run --config vitest.integration.config.ts --configLoader runner`.

The local `DATABASE_URL` should include `connection_limit=20&pool_timeout=20` (see `.env.example`). The pool size is per Prisma process: budget database connections across API, worker and test processes. Booking and invoice transactions allow 10 seconds for acquisition and 15 seconds for execution. Serialization failures and transaction timeouts retry the entire operation up to three times with exponential delay and jitter; exhausted contention becomes a domain conflict instead of exposing Prisma errors.

Billing uses a simulated gateway; the `BillingProvider` interface is designed so a real gateway (Stripe/Razorpay) could be added without touching business logic. Phase 7 implements the local simulator only; no real provider is integrated.

## Analytics and reporting

Phase 6 provides an admin dashboard at `/app/analytics`: KPI comparisons, revenue and status charts, an hourly heatmap, top services, staff utilization, local-date presets and custom filters. CSV appointment/revenue downloads and PDF revenue reports use the same applied filters. Exports require an active plan with exports enabled (the seeded PRO plan); analytics remains admin-only. No external service or account is used.

See [reporting definitions and behavior](docs/ANALYTICS.md) for revenue recognition, customer cohorts, the current-schedule limitation of utilization, Redis invalidation and local export access. Upgrade through the local simulated checkout in `/app/billing`. FREE retains KPI, revenue and status reporting; PRO enables the advanced charts and exports.

## Plans and simulated billing (Phase 7)

Open `/app/billing` as a tenant ADMIN. FREE includes one staff profile (including the owner) and 50 new bookings per tenant-local calendar month. PRO costs a simulated INR 999/month and includes unlimited staff, 1,000 new bookings/month, exports, advanced analytics and API/webhook entitlement. Limits come from the seeded `Plan.limits` JSON, not duplicated router constants. Run the normal seed on a fresh database; no additional Phase 7 migration is needed because the Gateway tables already exist.

Choose **Try simulated PRO checkout**, then **Pay successfully**, **Simulate card declined**, or **Simulate cancel** at `/mock-checkout/[id]`. The quote expires after 30 minutes. No card details are requested. Run both API and worker processes: the worker delivers the committed gateway events to `POST /webhooks/billing`, and the billing page refreshes the result. A successful checkout grants PRO only after webhook processing. Initial decline/cancel never grants PRO.

- `GATEWAY_SECRET` is a local signing secret, not an external API key. API and worker must use the same value.
- `GATEWAY_DUPLICATE_EVENTS=true` sends each event twice; `GATEWAY_REVERSE_EVENTS=true` reverses events within each queued batch. Defaults are false. Delivery retries five times with exponential backoff; exhausted jobs go to the existing dead-letter queue.
- Cancellation keeps PRO until the paid period ends. Failed renewals retain access for `SUBSCRIPTION_GRACE_HOURS` (default 72), unless cancellation is scheduled. Initial failed checkouts have no grace entitlement.
- The development-only **advance time** controls simulate renewal, renewal failure and immediate expiry. They do not change the system clock and are rejected server-side in production. Automated live charging is intentionally absent; use these controls to demonstrate renewals.
- A downgrade never deletes data. The earliest staff profiles (creation time, then ID) stay writable up to the plan limit. Excess profiles and their appointments become read-only for editing and new bookings. Deactivation and cancellation remain available to resolve commitments; existing invoices can still be settled. Over-quota monthly bookings block additional bookings until reset or upgrade. Upgrade restores staff access.
- Monthly usage counts successful new bookings, not the date of the appointment; cancellation does not refund usage. API counters count requests accepted by the limiter. The future API middleware has a Redis sliding window of 600 requests/minute/key for seeded PRO, with Retry-After and X-RateLimit-\* headers. API routes and key management remain Phase 8.

The integration suite covers signatures, concurrent replay, reversed events, checkout retries, downgrade limits and a real BullMQ job with a transient failure and HTTP delivery. Browser e2e execution is reported separately; a successful build is not an e2e claim.

### Billing engineering decisions

The gateway writes its own subscriptions/payments/events and a durable outbox transactionally. The provider adapter verifies exact raw-body HMAC-SHA256 signatures with a five-minute timestamp window and constant-time comparison, then checks simulator event ownership. BookWise records each provider event once and updates only the current gateway subscription with a strictly newer sequence, in the same transaction as its audit record. Events carry complete state snapshots, so out-of-order delivery cannot revive an expired subscription. Redis report/availability caches are invalidated after applied events and through a durable maintenance outbox; entitlement checks read the database and do not wait for cache expiry. See `docs/DECISIONS.md` for precise assumptions and verification status.

## Developer API and webhooks (Phase 8)

ADMINs on PRO can open `/app/developers` to create scoped API keys (shown once, stored hashed), revoke them, configure local webhook endpoints, send test events and inspect/retry deliveries. The REST API at `/v1` reuses booking rules and the per-key Redis limiter. Open `http://localhost:4000/v1/docs` for the generated OpenAPI spec and locally bundled Swagger UI. No CDN, external account or provider is involved.

See [developer setup, API contracts and receiver demo](docs/DEVELOPERS.md). The demo command is `pnpm webhook:receiver` after setting `WEBHOOK_SECRET` to the endpoint secret. It verifies HMAC signatures and prints received events. API and worker must share `WEBHOOK_ALLOWED_ORIGINS`; the defaults permit only the local receiver on port 4010.
