# Developer API and outgoing webhooks (Phase 8)

Everything runs locally. Start the normal API/web/worker processes with PostgreSQL and Redis already available; these features do not start Docker or require external accounts. An ADMIN uses `/app/developers`; creating/using API keys and enabling/delivering webhooks require PRO. After downgrade, listing/revoking keys and listing/disabling endpoints remain available.

## API keys

Create a named key with only the required scopes. The full `bw_…` key appears once. Copy it before dismissing the panel; losing it requires creating another key. The database stores SHA-256 plus a display prefix, never the full key. List responses and audit logs omit the hash and secret. Revocation applies to subsequent requests. Keys also stop working if their creating admin is deactivated/demoted or the tenant is deleted. Requests already in progress are not cancelled by revocation.

Use `Authorization: Bearer bw_…`. Keys are bound to their tenant; request bodies cannot select a tenant. Accepted authenticated requests update `lastUsedAt`. The scopes are:

| Scope                | Routes                                                |
| -------------------- | ----------------------------------------------------- |
| `services:read`      | `GET /v1/services`                                    |
| `availability:read`  | `GET /v1/availability`                                |
| `appointments:read`  | `GET /v1/appointments`                                |
| `appointments:write` | `POST /v1/appointments`, `PATCH /v1/appointments/:id` |

`GET /v1/services` lists active services. Appointment lists accept `id`, `serviceId`, `staffProfileId`, `status`, `from`, and `to`; `to` is exclusive. Both lists use ascending UUID order, `limit` (1–100, default 25), and an opaque `nextCursor` value to send as the next `cursor`. Foreign resource filters return 404. Appointment responses omit private notes, management tokens, persistence hashes and identity internals. Monetary values are integer minor units with currency.

Availability takes `serviceId`, `staffProfileId` (UUID or `ANY`), and tenant-local `from`/`to` dates (at most 31 days). Booking takes the same service/staff identifiers, an ISO timestamp with offset, guest name/email, and optional phone/notes. A **UUID `Idempotency-Key` header is required for POST**. Retry identical booking details with the same key; changed details return 409. Idempotency is tenant-scoped and bound to the creating admin identity through the existing booking service. PATCH supports exactly one action:

```json
{ "action": "reschedule", "startsAt": "2026-12-01T10:00:00+05:30", "staffProfileId": "ANY" }
```

```json
{ "action": "cancel", "reason": "Customer requested cancellation" }
```

```json
{ "action": "status", "status": "COMPLETED" }
```

Status actions accept `CONFIRMED`, `COMPLETED`, or `NO_SHOW`, subject to existing transition rules. PATCH does not use the booking-creation idempotency header. API keys act for their active creating admin, so admin booking-management permissions apply. All writes reuse the booking service, including availability revalidation, usage limits, transaction retries, idempotency conflicts and PostgreSQL overlap protection.

## Local API documentation and limits

Open `http://localhost:4000/v1/docs`. The OpenAPI 3.0.3 spec at `/v1/openapi.json` is generated from the same Zod input/output schemas used by the API. Swagger UI JavaScript/CSS are served from the installed package; there is no CDN or remote spec validator. Documentation and its fixed assets are public and contain no tenant data. The interactive requests require a scoped key. Authorization is not persisted across reloads.

PRO defaults to 600 requests/minute/key, configured by `Plan.limits.apiRequestsPerMinute`; FREE denies API access. Redis atomically evaluates a sliding window per tenant/key. Responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` (Unix seconds). A 429 additionally includes `Retry-After` in seconds. UsageCounter counts requests accepted by authentication/scope/plan/rate checks, including requests later rejected by input/business validation. Invalid, revoked, wrong-scope and rate-rejected requests do not consume the monthly usage counter. Redis failures fail closed.

## Outgoing webhooks

Create an endpoint, choose events, and copy its signing secret once. API responses never reveal it again; the worker stores the secret because HMAC signing needs the original key. A lost secret requires a new endpoint. Supported events are `appointment.created`, `appointment.updated`, `appointment.cancelled`, `appointment.completed`, and `subscription.updated`. Use enable/disable, send test event, and delivery log controls on the Developers page. The test button sends the first subscribed event with `test: true` and empty data.

`WEBHOOK_ALLOWED_ORIGINS` defaults to `http://localhost:4010,http://127.0.0.1:4010`. The API and worker must have the same operator-configured list. Add an explicit trusted local Docker receiver origin when needed, for example `http://webhook-receiver:4010`. URL credentials, fragments and non-HTTP protocols are rejected; redirects are never followed. This deliberately restricts delivery to trusted local receivers, not arbitrary tenant-selected internet or internal hosts. Do not add database, metadata or administrative service origins.

The worker emits JSON with stable `id`, `event`, `occurredAt` and `data`. Appointment data includes IDs, times and status; subscription data includes plan/status/period-end/cancellation. These are snapshots taken when the durable event is fanned out, not a historical change-data-capture stream. `occurredAt` is the dispatch snapshot time. Retries reuse the same payload and event ID. Consumers should reconcile current state if business events arrive out of order.

Headers:

```text
X-BookWise-Timestamp: <Unix seconds>
X-BookWise-Signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + raw_body)>
```

Verify the raw bytes and timestamp before parsing. The demo receiver accepts five minutes of clock skew, compares hashes in constant time and deduplicates event IDs in a bounded, in-memory 24-hour cache. Production-style consumers would persist deduplication in their own local database.

Delivery jobs retry failures/timeouts with exponential backoff (1, 2, 4, … seconds), up to **8 attempts per cycle**, with a 10-second HTTP timeout. Exhausted jobs enter the existing dead-letter queue. The delivery log records current-cycle status, attempts, HTTP response and next retry. Manual retry is allowed only after exhaustion or skip, resets the cycle and preserves the event ID/payload. Disabled endpoints or lost PRO entitlement are marked `SKIPPED`; re-enable/upgrade before retrying. A receiver may see a duplicate if the worker crashes after HTTP success but before recording it. Stable fanout IDs and a transactional outbox prevent duplicate delivery records when the source job is retried.

## Demo receiver

After creating an endpoint for `http://127.0.0.1:4010/events`, run in PowerShell:

```powershell
$env:WEBHOOK_SECRET = '<paste the secret shown once>'
pnpm webhook:receiver
```

For a retry demonstration, set `$env:WEBHOOK_FAIL_FIRST = '2'` before starting it. It returns 503 twice, then verifies/prints the event and returns 200. Optional `WEBHOOK_RECEIVER_HOST` and `WEBHOOK_RECEIVER_PORT` default to `127.0.0.1` and `4010`; use `0.0.0.0` only when intentionally exposing a container receiver. The signature secret is never printed. Keep the API and worker running, then use **Send test event**. No Docker command is run by the script.

## Verification

`pnpm test:db` uses the running local services and isolated fixture tenants. Phase 8 tests cover every scope, revoked keys, foreign IDs on every data route, DTO privacy, HTTP rate-limit headers/usage, REST idempotency and contention, admin-only management, local docs/assets, event fanout replay, signature tampering, real BullMQ retry success, eight-attempt exhaustion and manual retry. The full check results are recorded in `docs/DECISIONS.md`; a build is not a claim of browser E2E verification.
