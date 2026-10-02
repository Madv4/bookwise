import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Express, Response } from 'express';
import { format } from 'fast-csv';
import PDFDocument from 'pdfkit';
import { DateTime } from 'luxon';
import { getTenantDb, type TenantDb } from '@bookwise/db';
import {
  reportFilterSchema,
  planLimitsSchema,
  PlanLimitError,
  UnauthorizedError,
  ValidationError,
  type AnalyticsReport,
  type Actor,
  type ReportFilter,
} from '@bookwise/shared';
import { authenticateBearer } from '../../trpc.js';
import { rateLimit } from '../../rate-limit.js';
import { analyticsReport, appointmentFilter, reportContext } from './service.js';

export const exportPaths = [
  '/exports/appointments.csv',
  '/exports/revenue.csv',
  '/exports/revenue.pdf',
] as const;
export function csvCell(value: string) {
  // CSV quoting does not prevent spreadsheet formula evaluation.
  let first = 0;
  while (first < value.length && (value.charCodeAt(first) <= 32 || /\s/.test(value[first]!)))
    first++;
  return (first < value.length && '=+@-'.includes(value[first]!)) || /^[\t\r\n]/.test(value)
    ? `'${value}`
    : value;
}
async function requireExports(db: TenantDb, actor: Actor) {
  const subscription = await db.subscription.findUnique({
    where: { tenantId: actor.tenantId },
    include: { plan: true },
  });
  if (
    !subscription ||
    !['ACTIVE', 'TRIALING'].includes(subscription.status) ||
    +subscription.currentPeriodEnd <= Date.now() ||
    !planLimitsSchema.parse(subscription.plan.limits).exports
  )
    throw new PlanLimitError('Exports require an active plan with exports enabled');
}
async function* appointmentRows(
  db: TenantDb,
  filter: ReportFilter,
  timezone: string,
  start: Date,
  end: Date,
  signal: AbortSignal,
) {
  let cursor: string | undefined;
  while (!signal.aborted) {
    const rows = await db.appointment.findMany({
      where: {
        ...appointmentFilter(filter),
        startsAt: { gte: start, lt: end },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: 500,
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        currency: true,
        priceMinor: true,
        serviceName: true,
        guestName: true,
        service: { select: { name: true } },
        staff: { select: { displayName: true } },
        customer: { select: { user: { select: { name: true } } } },
      },
    });
    for (const row of rows) {
      if (signal.aborted) return;
      yield [
        row.id,
        row.startsAt.toISOString(),
        DateTime.fromJSDate(row.startsAt).setZone(timezone).toISO(),
        timezone,
        row.endsAt.toISOString(),
        row.status,
        csvCell(row.serviceName || row.service.name),
        csvCell(row.staff.displayName),
        csvCell(row.customer?.user.name ?? row.guestName ?? ''),
        row.currency,
        row.priceMinor,
      ];
    }
    if (rows.length < 500) return;
    cursor = rows.at(-1)!.id;
  }
}
async function* revenueRows(
  db: TenantDb,
  filter: ReportFilter & { currency: string },
  timezone: string,
  start: Date,
  end: Date,
  signal: AbortSignal,
) {
  let cursor: string | undefined;
  while (!signal.aborted) {
    const rows = await db.invoice.findMany({
      where: {
        status: 'PAID',
        currency: filter.currency,
        paidAt: { gte: start, lt: end },
        appointment: appointmentFilter(filter),
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: 500,
      select: {
        id: true,
        number: true,
        appointmentId: true,
        paidAt: true,
        currency: true,
        subtotalMinor: true,
        taxMinor: true,
        totalMinor: true,
        paymentMethod: true,
      },
    });
    for (const row of rows) {
      if (signal.aborted) return;
      yield [
        row.id,
        csvCell(row.number),
        row.appointmentId,
        row.paidAt!.toISOString(),
        DateTime.fromJSDate(row.paidAt!).setZone(timezone).toISODate(),
        timezone,
        row.currency,
        row.subtotalMinor,
        row.taxMinor,
        row.totalMinor,
        row.paymentMethod,
      ];
    }
    if (rows.length < 500) return;
    cursor = rows.at(-1)!.id;
  }
}
export function revenuePdf(report: AnalyticsReport, business: string) {
  const pdf = new PDFDocument({
    size: 'A4',
    margin: 45,
    info: { Title: 'BookWise revenue report', Author: business },
  });
  const money = (minor: number) => `${report.currency} ${(minor / 100).toFixed(2)}`;
  pdf.fontSize(20).text('Revenue report').fontSize(12).text(business).moveDown();
  pdf
    .text(`${report.current.from} to ${report.current.to} | ${report.timezone}`)
    .text(`Generated: ${report.generatedAt}`)
    .moveDown();
  pdf
    .text(
      `Filters: service ${report.filters.serviceId ?? 'all'}; staff ${report.filters.staffProfileId ?? 'all'}; status ${report.filters.status ?? 'all'}; currency ${report.currency}`,
      { width: 500 },
    )
    .moveDown();
  pdf
    .text(`Revenue: ${money(report.current.kpis.revenueMinor)}`)
    .text(
      `Previous period (${report.previous.from} to ${report.previous.to}): ${money(report.previous.kpis.revenueMinor)}`,
    )
    .text(`Change: ${money(report.current.kpis.revenueMinor - report.previous.kpis.revenueMinor)}`)
    .moveDown();
  pdf
    .fontSize(10)
    .text(
      'Cash basis: paid invoice totals, including tax, bucketed by payment date. Unpaid invoices are excluded. Appointment filters apply to the related booking.',
    )
    .moveDown();
  const header = () =>
    pdf.fontSize(11).text('Local date                     Paid revenue').moveDown(0.5);
  header();
  for (const row of report.current.revenueByDay) {
    if (pdf.y > 745) {
      pdf.addPage();
      header();
    }
    pdf.fontSize(10).text(`${row.date}                     ${money(row.revenueMinor)}`);
  }
  return pdf;
}
function headers(res: Response, name: string, type: string) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
}
export function registerReportExports(app: Express) {
  for (const path of exportPaths)
    app.get(path, async (req, res, next) => {
      const abort = new AbortController();
      res.on('close', () => {
        if (!res.writableFinished) abort.abort();
      });
      try {
        const identity = await authenticateBearer(req.headers.authorization);
        if (!identity) throw new UnauthorizedError();
        const input = reportFilterSchema.safeParse(req.query);
        if (!input.success)
          throw new ValidationError('Invalid report filters', input.error.flatten());
        const db = getTenantDb(identity.actor.tenantId);
        const { tenant, filter, range } = await reportContext(db, identity.actor, input.data);
        await rateLimit(`export:${identity.actor.id}`, 15);
        await requireExports(db, identity.actor);
        if (path.endsWith('.pdf')) {
          const report = await analyticsReport(db, identity.actor, filter);
          const pdf = revenuePdf(report, tenant.name);
          headers(res, `revenue-${filter.from}-${filter.to}.pdf`, 'application/pdf');
          const done = pipeline(pdf, res, { signal: abort.signal });
          pdf.end();
          await done;
        } else {
          const appointments = path.includes('appointments');
          const rows = appointments
            ? appointmentRows(db, filter, tenant.timezone, range.start, range.end, abort.signal)
            : revenueRows(db, filter, tenant.timezone, range.start, range.end, abort.signal);
          const columns = appointments
            ? [
                'id',
                'starts_at_utc',
                'starts_at_local',
                'timezone',
                'ends_at_utc',
                'status',
                'service',
                'staff',
                'customer',
                'currency',
                'price_minor',
              ]
            : [
                'invoice_id',
                'invoice_number',
                'appointment_id',
                'paid_at_utc',
                'paid_date_local',
                'timezone',
                'currency',
                'subtotal_minor',
                'tax_minor',
                'total_minor',
                'payment_method',
              ];
          headers(
            res,
            `${appointments ? 'appointments' : 'revenue'}-${filter.from}-${filter.to}.csv`,
            'text/csv; charset=utf-8',
          );
          await pipeline(
            Readable.from(rows),
            format({ headers: columns, writeHeaders: true, alwaysWriteHeaders: true }),
            res,
            { signal: abort.signal },
          );
        }
      } catch (error) {
        if (!abort.signal.aborted) next(error);
      }
    });
}
