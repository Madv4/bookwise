# Analytics and exports (Phase 6)

Open `/app/analytics` as a tenant admin. Today, last 7 days, last 30 days and this-month presets use the tenant timezone. A custom range is inclusive and limited to 366 calendar days. Apply filters before exporting; downloads use the applied date, service, staff, appointment-status and currency filters, not unsaved form values. Previous-period cards and the revenue comparison line use the immediately preceding equal number of local calendar days. The previous line is aligned by day position, not by weekday.

## Metric definitions

| Metric                       | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Revenue                      | Paid invoice `totalMinor` including tax, selected by payment timestamp. Unpaid invoices and other currencies are excluded. Staff/service/status filters apply to the related appointment, regardless of its appointment date.                                                                                                                                                                                                                               |
| Appointments                 | All matching appointments whose start is in the selected local date range, including cancellations.                                                                                                                                                                                                                                                                                                                                                         |
| Completion / no-show rate    | Completed or no-show count divided by completed + no-show outcomes. Zero when there are no outcomes; pending, confirmed and cancelled appointments do not enter this denominator.                                                                                                                                                                                                                                                                           |
| Average booking value        | Sum of quoted appointment prices divided by non-cancelled appointment count. This is booking value, not collected revenue.                                                                                                                                                                                                                                                                                                                                  |
| New / returning customers    | Distinct registered memberships or guest email addresses with matching non-cancelled bookings. Returning means a non-cancelled appointment before the period anywhere in this tenant, regardless of the active service/staff/currency filters. Guest email and registered membership identities are deliberately separate; guests are not silently linked to accounts. Bookings without either identifier are exposed separately as `unidentifiedBookings`. |
| Busiest hours / top services | Non-cancelled bookings grouped by local weekday/hour and service. Top services returns at most ten entries.                                                                                                                                                                                                                                                                                                                                                 |
| Staff utilization            | Union of confirmed, completed and no-show service intervals intersected with available working time, divided by available time. Breaks and global/staff time off are subtracted. Buffers are not service time. Overlapping intervals are not double-counted. No available time returns null (N/A).                                                                                                                                                          |

Utilization uses the **current persisted recurring schedule**, including retained schedules for archived staff, because historical schedule versions are not stored. It is a capacity estimate, not a historical timesheet. Date conversion accounts for 23/25-hour DST days. Repeated shift boundaries span both UTC occurrences; nonexistent boundaries close that shift, matching booking behavior.

Amounts stay in integer minor units through aggregation. Display follows BookWise's existing two-decimal money convention. A report uses exactly one currency (tenant currency by default); it never adds different currencies or applies exchange rates.

## API, caching and isolation

`analytics.report` is an admin-only tRPC query with shared Zod input/output DTOs. Its input is `{ from, to, serviceId?, staffProfileId?, status?, currency? }`. Foreign staff/service IDs return 404. All reads use the tenant-scoped Prisma client. Prisma GROUP BY/SUM/COUNT queries perform database aggregation; grouped timestamps are then projected into tenant-local day/hour buckets. No raw SQL escape hatch was added to the scoped client. Current and comparison periods are read in one repeatable-read transaction.

Redis caches validated aggregates for **300 seconds**. Keys include tenant ID, tenant timezone, normalized filters and the analytics version. Booking create/status/cancel/reschedule, invoice payment recording, setup edits (including schedules, holidays and timezone), and accepted staff invitations invalidate via version increments after commit. A report already in progress may fill an obsolete version key, which expires normally and cannot overwrite the current version. Cache failures fall back to database reads; failed invalidation can leave results stale until TTL expiry. Direct SQL edits outside application services do not issue invalidations.

The dashboard uses TanStack Query, refreshes every five minutes, and supplies text/table equivalents for charts. Empty, loading, input-validation and request-error states are explicit.

## Downloads

All routes require bearer authentication, an active admin membership and the centralized exports entitlement. Use Phase 7's simulated checkout in `/app/billing` to activate PRO. Failed renewals retain access during the configured grace period; cancellations and expiry fall back to FREE. FREE retains KPIs, revenue and status reporting; heatmap, top services and utilization are withheld by the API unless advancedAnalytics is enabled. Entitlements are rechecked after reading cached reports, so downgrade cannot expose a cached PRO response.

- `GET /exports/appointments.csv`: selected appointments, UTC/local start time, timezone, status, service/staff/customer display names, currency and quoted price in minor units. No private notes or management tokens.
- `GET /exports/revenue.csv`: selected paid invoice receipts, UTC/local payment date, currency and subtotal/tax/total in minor units. These rows sum to the report's revenue definition.
- `GET /exports/revenue.pdf`: business, applied filters, current/previous revenue totals and local daily revenue table.

CSV exports use 500-row keyset pages, an async generator and a backpressure-aware stream pipeline. An aborted download stops further page reads. CSV quoting handles commas/newlines and formula-like user values are prefixed with an apostrophe. Empty CSVs retain their header. PDFKit streams a bounded report (at most 366 daily rows), repeating table headings after page breaks. Downloads are private/no-store, and tokens never enter URLs. PDFKit uses bundled Latin fonts, consistent with the invoice PDF; full multilingual PDF typography remains a wider hardening item.

CSV pages reflect live committed data as they are read; they do not hold a long-running database snapshot. The dashboard/PDF aggregate uses a consistent snapshot and may be cached for five minutes. This distinction matters if another admin edits records during a download.

## Verification fixture

The PostgreSQL fixture uses two tenants, two in-scope staff/services, two registered customers and a repeated guest email. For 5–6 January 2026 in Asia/Kolkata, the hand-calculated INR results are:

- Revenue 61,000 minor units (11,000 and 50,000 by local day); previous period 7,000.
- Five appointments: two completed, one no-show, one confirmed and one cancelled.
- Completion 66.6667%, no-show 33.3333%; two new customers and one returning.
- Average booking value `(10,000 + 20,000 + 30,000 + 50,000) / 4 = 27,500`.
- Staff utilization `120 / 180 = 66.6667%` and `60 / 300 = 20%` after overlapping schedule exclusions.

The suite also exercises currency and boundary exclusions, all export permissions, foreign IDs, spreadsheet formula protection, 501-row CSV paging, PDF completion, Redis TTL/cache hits and invalidation after cancellation, schedule, payment and timezone writes. Run `pnpm test:db`; unit tests additionally cover DST intervals and date/filter validation.
