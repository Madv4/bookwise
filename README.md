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

Billing uses a simulated gateway; the `BillingProvider` interface is designed so a real gateway (Stripe/Razorpay) could be added without touching business logic. The gateway is scheduled for phase 7 and is not implemented yet.
