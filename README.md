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

Billing uses a simulated gateway; the `BillingProvider` interface is designed so a real gateway (Stripe/Razorpay) could be added without touching business logic. The gateway is scheduled for phase 7 and is not implemented yet.

## Analytics and reporting

Phase 6 provides an admin dashboard at `/app/analytics`: KPI comparisons, revenue and status charts, an hourly heatmap, top services, staff utilization, local-date presets and custom filters. CSV appointment/revenue downloads and PDF revenue reports use the same applied filters. Exports require an active plan with exports enabled (the seeded PRO plan); analytics remains admin-only. No external service or account is used.

See [reporting definitions and behavior](docs/ANALYTICS.md) for revenue recognition, customer cohorts, the current-schedule limitation of utilization, Redis invalidation and local export access. Phase 7 billing checkout is not part of this implementation.
