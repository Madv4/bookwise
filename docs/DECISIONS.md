# Engineering decisions

## Foundation

- IDs are UUIDs. Every tenant-owned join, counter and gateway row also carries tenantId, including StaffService. Compound foreign keys will prevent associations across tenants at the database boundary.
- Money is integer minor units. Timestamps use PostgreSQL timestamptz(3). Working hours use validated wall-clock strings.
- Overnight shifts must be split at midnight. Invalid spring-forward wall times are omitted; repeated fall-back times retain both UTC instants.
- The production environment refuses built-in development signing keys. Local defaults are demonstration configuration, not production credentials.
- An outbox table is added for durable post-commit queue publication. It is tenant-owned.
- This workspace had no existing repository. Implementation starts here with a new local Git repository.
- Environment blocker: Docker is not installed or discoverable on PATH. Container execution and real PostgreSQL/Redis integration checks cannot be claimed as passed here. Compose definitions are provided; no in-memory database will stand in for PostgreSQL concurrency tests.

## Verification status

Phase 7 implementation and verification are recorded at the end of this file. Earlier checkpoints are historical. Phases 8–10 and remaining earlier-phase hardening gaps are outside this checkpoint.

- Foundation checks: Prisma schema validation, lint, typecheck and 38 unit tests passed. Vitest uses its runner config loader to avoid a Windows sandbox restriction in config bundling. Turbo explicitly passes Windows home variables required by pnpm. PostgreSQL integration tests remain unrun (services unavailable).
- pnpm 11.19.0 matches the provided local runtime; build-script allowances are explicit. No Git identity was configured. Setting a local author and writing a phase commit both failed because .git remained protected after a write permission grant. No phase commits have been created.

## Auth and tenancy

- Every authenticated request rechecks active membership and tenant status; JWT role claims do not override current database permissions.
- Tenant-scoped Prisma operations reject raw queries, global identity access, nested relation writes and tenant reassignment. Compound tenant foreign keys additionally enforce relationship ownership. Raw queries are confined to infrastructure probes, auth, seed and integration fixtures.
- Staff limits are checked under a tenant advisory lock during invite acceptance. Existing accounts must prove their existing password; an invitation cannot reset another user's credentials or downgrade an ADMIN membership.
- Account token requests have the same response for unknown addresses. Single-use claims use a conditional database update inside the mutation transaction.
- NEXTAUTH session output is structurally validated before dashboard access. Credentials is the only Auth.js provider; email links are implemented through the application's own hashed-token flow.
- Production secrets are validated lazily at request time in the web app, so builds need no embedded signing secrets.
- Standard Next.js output is used on Windows because standalone copying requires unavailable symlink privileges. Linux container builds retain standalone output.
- Auth email outbox publication is implemented in phase 5's worker. Live delivery remains unverified without Redis/PostgreSQL/Mailpit.
- Dependency audit triggered patch upgrades to Next.js, tRPC, Vitest, Turbo and mail libraries. Auth.js v5 is still a prerelease on the registry, and any remaining advisories must be reported rather than suppressed.

## Phase 2 and 3 checkpoint

- Current lint, strict typecheck (including tests), 118 tests, and production build pass. Dependency audit reports zero vulnerabilities after patch upgrades. Real PostgreSQL/Redis tests remain unrun; no CI result is claimed.
- Core setup mutations use scoped transactions with audit records and cache version invalidation. Existing appointment snapshots survive service edits and archival. Admin memberships cannot be deactivated through staff management.
- Split shifts must be non-overlapping; breaks must fit within one shift. Schedule replacement uses Serializable isolation. The setup UI groups related controls in one screen with cursor pagination for record lists.
- Phase commits remain blocked by filesystem protection of .git. Continue source work without pretending commits exist.
- Remaining setup polish: staff-specific time-off controls, assignment overrides/removal, full onboarding wizard, and centralization of all UI strings remain for hardening.

## Booking decisions

- Serializable transactions revalidate availability, enforce usage and write durable outbox events atomically; exclusion constraints remain the last overlap guard. Retry serialization failures up to three times with jitter. This uses the Serializable option permitted in section 6 rather than staff advisory locks.
- ANY chooses least booked duration within the local day, then rotates sorted tied staff IDs using that day's appointment count. Public availability unions duplicate start times; booking always recomputes staff assignment.
- Public management tokens are deterministic HMAC capabilities bound to tenant and appointment IDs; only their SHA-256 hash is stored. Rotating AUTH_SECRET invalidates these links. API logs omit query strings.
- Rescheduling updates the original row atomically, retains quoted price, and recomputes effective duration. Customers and guest tokens must respect the cancellation window for rescheduling as well.
- Invoice numbering starts at one per tenant and local year; atomic counter upserts take PostgreSQL row locks inside the completion transaction.
- Phase 4 checks: lint, typecheck and 132 tests pass. PostgreSQL concurrency, idempotency, rollback, direct-SQL exclusion and full isolation fixtures are written but unrun. No database performance benchmark is claimed.

## Worker checkpoint

- Durable outbox dispatch, local SMTP templates, UTC ICS attachments, delayed reminders, in-app notifications, retry controls and dead-letter queues are implemented. Reminder jobs check the current appointment start to skip stale reschedule deliveries. SMTP delivery is at-least-once: a crash after sending but before logging can duplicate an email.
- Phase 5 lint, typecheck, 135 unit tests and production build passed. Live queue scheduling, cancellation and Mailpit delivery require the unavailable local services; this is not a completed runtime verification.
- Outgoing webhook delivery currently permits only the local demo receiver on port 4010. Configurable Docker receiver addressing and full developer UI remain in phase 8. The gateway queue awaits phase 7.

## Invoice decisions (phase 6 in progress)

- Admins and owning customers can download PDFs with bearer authentication. Tokens never enter download URLs. Staff can list and record payment only for invoices associated with their own appointments; they cannot download invoice PDFs.
- Manual payment is an atomic ISSUED-to-PAID transition and creates an audit entry in the same transaction. A repeated request with the same method returns the existing receipt; a conflicting method or invalid state returns a conflict. No real online customer payment is collected.
- New bookings snapshot service currency and name alongside price. Rescheduling keeps these snapshots. The migration backfills older records from their current service because historic values cannot be recovered. Existing issued invoices retain their stored currency and amounts.
- Invoice PDFs stream from PDFKit with private/no-store headers. Built-in Latin fonts avoid external font downloads; full multilingual PDF typography remains a hardening item. Business contact details reflect the current tenant; service name, currency and price reflect booking snapshots.
- Invoice list pagination uses descending UUID order with an explicit keyset comparison (stable paging, not chronological order). The next reporting work is analytics aggregation/cache and plan-gated CSV/PDF exports.
- Invoice checkpoint: lint, strict typecheck (now including worker tests), 141 unit tests and the production build pass. Real database invoice isolation, payment concurrency and authenticated PDF HTTP fixtures are written but remain unrun. The snapshot migration has not been applied locally. Phase 6 is incomplete; analytics and exports are still pending.

## Local database verification and contention fixes

- Superseding the earlier infrastructure blocker: the user supplied running localhost PostgreSQL, Redis and Mailpit. No Docker command was used. The first real integration run reproduced exactly four failures (59 passed): service/settings output validation, 20-way booking contention, and eight concurrent payment retries.
- Service and settings response schemas now strip unknown persistence fields while mutation inputs remain strict. Schedule queries map hours and breaks to explicit wall-time DTOs. The other procedure outputs were audited: their Zod object output validators already strip unknown fields, including nested appointment/invoice responses; no passthrough response schemas are used.
- Local `.env`, `.env.example` and the default URL specify `connection_limit=20&pool_timeout=20`. Pools are per process and must fit the PostgreSQL connection budget. Booking mutations and payment recording use 10-second transaction acquisition and 15-second execution bounds.
- A shared transaction helper retries P2034 and P2028 up to three times after the initial attempt, with exponential delay and jitter. Exclusion violations (23P01 / appointment_no_overlap) become SLOT_TAKEN immediately; exhausted booking contention also becomes SLOT_TAKEN. Payment contention uses INVOICE_STATE and retains the conditional ISSUED-to-PAID update plus audit write in one transaction. Unrelated errors are not reclassified.
- The original 63 integration tests passed without changing their assertions. Three additional real-database DTO round-trip tests bring the integration suite to 66 tests across four files; all passed. This includes exactly one booking plus nineteen SLOT_TAKEN results, and one payment timestamp plus one audit entry across eight retries. The unit suite passed 152 tests across 15 files. Earlier results remain historical checkpoints, not current blockers.
- `pnpm test:db` loads `.env` and runs the database config; `pnpm test` explicitly warns that DB tests were not run. The runner config loader avoids this Windows sandbox's default esbuild config-loader failure. Prisma client generation must finish before starting tests on Windows to avoid locking its engine DLL.

## Phase 6 completion

- Added the admin-only `analytics.report` API and `/app/analytics` dashboard with all requested KPIs, five chart types, tenant-local presets/custom dates, staff/service/status/currency filters and an immediately preceding equal-length comparison period. Reporting definitions, assumptions and the hand-calculated fixture are documented in `docs/ANALYTICS.md`.
- Revenue is cash-basis paid invoice totals including tax, grouped by local payment day. Booking metrics use local appointment-start dates. Completion/no-show denominators include only completed + no-show outcomes. Guest email and registered membership identities remain separate; currencies are never summed together. Staff utilization is an explicitly labelled current-schedule estimate, net of breaks and time off, not a reconstructed historical timesheet.
- SQL aggregation uses the existing scoped Prisma GROUP BY/SUM/COUNT interface; grouped timestamps are converted into tenant-local buckets in application code. No raw SQL bypass was added. Reports read both periods in one repeatable-read snapshot and cache validated DTOs in Redis for 300 seconds. Tenant/timezone/filter/version keys prevent cross-tenant cache reuse. Relevant booking, setup, invitation and payment writes invalidate after commit.
- Added authenticated/admin-only, plan-enabled appointment/revenue CSV exports and a revenue PDF. All reuse the report filters and reject foreign IDs. CSV streams use 500-row keyset pages with backpressure and abort handling; names that could become spreadsheet formulas are escaped. PDF reports are bounded to 366 daily rows. Live CSV pages are not a long-running snapshot; cached aggregate reports can lag external SQL edits for five minutes.
- Re-read repository instructions and existing decisions before this phase. PostgreSQL, Redis and Mailpit were already running; no Docker process was started. The initial Prisma engine lock cleared after the user closed possible lockers; subsequent generation succeeded.
- Actual final verification: `pnpm test` passed **166 tests in 17 files**; `pnpm test:db --reporter verbose` passed **82 tests in 5 files**. `pnpm lint` exited 0; `pnpm typecheck` completed all seven Turbo tasks plus the test TypeScript check; `pnpm build` completed all five tasks and generated `/app/analytics`. Next.js still emits the existing warning that its ESLint plugin is not configured. Browser-driven UI/e2e verification was not run or claimed.
- The integration suite proves the hand-calculated KPI/chart fixture, timezone/payment boundaries, currency/filter handling, staff/customer denial, cross-tenant export denial, 501-row CSV pagination, complete PDF output and cache invalidation after cancellation, schedule, payment and timezone updates. Original booking and payment concurrency tests also pass. New procedure/routes are registered in the isolation harness. Work stops here as requested; no Phase 7 billing implementation was started.

## Phase 7 billing decisions

- Re-read AGENTS.md, these decisions and requirements section 8.7. Used the running localhost services; no Docker startup, external account, real payment provider or card data collection. Existing Gateway\* tables support this phase without a migration.
- FREE/PRO catalog values are read through the scoped client. Global Plan reads explicitly reject relation includes/selects and all writes. The shared planAccess/requireFeature/assertWithinLimit helpers cover staff allocation, booking counts, exports, advanced analytics, outgoing webhook entitlement and future API rate limiting. Old Plan JSON without apiRequestsPerMinute defaults to 600; FREE's api=false still denies access. Fresh seeds explicitly store zero for FREE and 600 for PRO.
- Subscription billing prices are in INR; appointment currencies remain independently configurable. Checkout snapshots the seeded price in one PENDING GatewayPayment row, which becomes SUCCEEDED, DECLINED or CANCELLED exactly once. Pending checkouts expire after 30 minutes; repeated creation reuses the current unexpired checkout. Token hashes are stored, tokens are derived with HMAC, and every checkout query/action also requires the owning tenant's ADMIN membership.
- Checkout and dev actions use Serializable transactions with bounded retries. The gateway commits immutable complete-state events and an outbox batch atomically. Billing stays FREE until the signed webhook applies a successful event. Dev renewal request UUIDs make retries idempotent. Renewal simulation advances the billing period; failure sets its end to now to demonstrate grace, and expiry revokes immediately. The production handler disables dev controls. There is no automatic real or simulated recurring charge; demos explicitly trigger renewal.
- HMAC covers timestamp plus exact raw bytes before JSON parsing. A five-minute clock-skew window and constant-time hash comparison reject bad/stale signatures with 401. Simulator-specific event validation lives in the provider adapter; BookWise's state-transition handler depends only on the normalized event. The adapter verifies tenant/event/subscription ownership against its gateway ledger.
- BillingEvent.providerEventId is unique. Event insertion, conditional sequence update and audit occur atomically. Only the currently linked gateway subscription and a strictly greater sequence can change BookWise state. Late events from replaced checkouts and repeated deliveries are acknowledged without changes. Each applied event invalidates analytics/availability directly plus a durable maintenance outbox as recovery.
- Cancellation means cancel at period end. ACTIVE access ends at the timestamp; PAST_DUE paid subscriptions get the configured 72-hour grace, except scheduled cancellations. Initial failed payment uses EXPIRED/FREE and gets no grace. Hourly maintenance uses an updatedAt guard to avoid overwriting concurrent renewals, records expiry history/audit and queues cache invalidation. Access checks enforce expiry even if the worker is delayed.
- Downgrade never deletes tenant data. Earliest staff profiles (createdAt then ID) remain eligible; excess staff are hidden from public booking choices and edits, schedules, rescheduling and status/private-note writes are blocked. Cancellation/deactivation and invoice settlement remain allowed to resolve existing obligations. Existing monthly appointments stay readable/manageable; the cumulative creation counter blocks new bookings above the lower limit. Re-upgrade restores eligibility. Booking usage counts successful creation in the tenant-local calendar month and is not refunded on cancellation.
- Basic analytics retains KPI/revenue/status data; advanced chart arrays are withheld on FREE after cache lookup. Export entitlement is checked for every request. The API limiter is ready for authenticated Phase 8 key middleware: atomic Redis sliding window, per-key isolation, data-driven rate, headers and accepted-request usage count. No Phase 8 API route or key-management feature was introduced.
- Billing history uses stable descending UUID keyset pagination, with arrival timestamps displayed, rather than claiming chronological UUID order. API output schemas strip persistence-only fields. The frontend uses the existing TanStack Query pattern and local status toasts; it has explicit loading/error/empty states.

### Phase 7 final verification

- Actual local results: `pnpm test` passed **168 tests in 18 files**, including the explicit warning that DB tests are separate. `pnpm test:db` passed **104 tests in 6 files** against the existing PostgreSQL/Redis services. This includes all original booking/payment concurrency cases, admin and tenant isolation, malformed/stale signatures, concurrent webhook replay, reversed event ordering, checkout retries, downgrade restrictions, per-key API limiting and real BullMQ retry/HTTP delivery.
- `pnpm lint` exited 0. `pnpm typecheck` completed seven Turbo tasks (five cached) plus the test TypeScript check. `pnpm build` completed five tasks (two cached), compiling API/worker and generating both new web routes. The pre-existing Next.js warning about its missing ESLint plugin remains. No browser-driven UI/e2e or CI result is claimed.
- The first final DB run caught an incorrect new isolation assertion after adding two history fixture rows (103 passed, one failed). The test now compares before/after counts to prove zero added writes; its expected HTTP 404 was already correct. The complete rerun passed 104/104. No existing test assertion was weakened to hide an application failure.
- Work stops after Phase 7. No Docker startup or Phase 8 implementation was performed.
