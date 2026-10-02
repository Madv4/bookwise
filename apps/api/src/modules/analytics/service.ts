import { createHash } from 'node:crypto';
import { DateTime } from 'luxon';
import type { TenantDb, Prisma } from '@bookwise/db';
import {
  analyticsReportSchema,
  reportFilterSchema,
  statusSchema,
  NotFoundError,
  ForbiddenError,
  type Actor,
  type ReportFilter,
} from '@bookwise/shared';
import { logger, redis } from '../../config.js';
import { transactionOptions } from '../../transactions.js';
import { reportRange, utilization } from './math.js';

type ReportDb = Pick<TenantDb, 'appointment' | 'invoice' | 'service' | 'staffProfile' | 'timeOff'>;
export function appointmentFilter(filter: ReportFilter): Prisma.AppointmentWhereInput {
  return {
    ...(filter.serviceId ? { serviceId: filter.serviceId } : {}),
    ...(filter.staffProfileId ? { staffProfileId: filter.staffProfileId } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.currency ? { currency: filter.currency } : {}),
  };
}
export async function reportContext(db: TenantDb, actor: Actor, input: ReportFilter) {
  if (!actor.isActive || actor.role !== 'ADMIN') throw new ForbiddenError();
  const filter = reportFilterSchema.parse(input);
  const tenant = await db.tenant.findUnique({ where: { id: actor.tenantId } });
  if (!tenant || tenant.deletedAt) throw new NotFoundError();
  if (filter.serviceId && !(await db.service.findUnique({ where: { id: filter.serviceId } })))
    throw new NotFoundError();
  if (
    filter.staffProfileId &&
    !(await db.staffProfile.findUnique({ where: { id: filter.staffProfileId } }))
  )
    throw new NotFoundError();
  return {
    tenant,
    filter: { ...filter, currency: filter.currency ?? tenant.currency },
    range: reportRange(filter.from, filter.to, tenant.timezone),
  };
}
async function period(db: ReportDb, filter: ReportFilter & { currency: string }, timezone: string) {
  const range = reportRange(filter.from, filter.to, timezone);
  const match = appointmentFilter(filter);
  const where = { ...match, startsAt: { gte: range.start, lt: range.end } };
  // Prisma emits tenant-scoped GROUP BY / SUM / COUNT SQL. Only grouped facts cross
  // the boundary; local day/hour bucketing happens here without granting raw SQL.
  const [groups, receipts, customers, staff, services, timeOff] = await Promise.all([
    db.appointment.groupBy({
      by: ['startsAt', 'endsAt', 'status', 'serviceId', 'staffProfileId'],
      where,
      _count: { _all: true },
      _sum: { priceMinor: true },
    }),
    db.invoice.groupBy({
      by: ['paidAt'],
      where: {
        status: 'PAID',
        currency: filter.currency,
        paidAt: { gte: range.start, lt: range.end },
        appointment: match,
      },
      _sum: { totalMinor: true },
    }),
    db.appointment.groupBy({
      by: ['customerMembershipId', 'guestEmail'],
      where: { AND: [where, { status: { not: 'CANCELLED' } }] },
      _count: { _all: true },
    }),
    db.staffProfile.findMany({
      where: {
        ...(filter.staffProfileId ? { id: filter.staffProfileId } : {}),
        ...(filter.serviceId
          ? {
              OR: [
                { services: { some: { serviceId: filter.serviceId } } },
                { appointments: { some: where } },
              ],
            }
          : {}),
      },
      include: { hours: true, breaks: true },
    }),
    db.service.findMany({ select: { id: true, name: true } }),
    db.timeOff.findMany({
      where: { startsAt: { lt: range.end }, endsAt: { gt: range.start } },
      select: { staffProfileId: true, startsAt: true, endsAt: true },
    }),
  ]);
  const memberIds = customers.flatMap((row) =>
    row.customerMembershipId ? [row.customerMembershipId] : [],
  );
  const emails = customers.flatMap((row) =>
    !row.customerMembershipId && row.guestEmail ? [row.guestEmail] : [],
  );
  const history = customers.length
    ? await db.appointment.groupBy({
        by: ['customerMembershipId', 'guestEmail'],
        where: {
          status: { not: 'CANCELLED' },
          startsAt: { lt: range.start },
          OR: [
            { customerMembershipId: { in: memberIds } },
            { customerMembershipId: null, guestEmail: { in: emails } },
          ],
        },
      })
    : [];
  const identity = (row: { customerMembershipId: string | null; guestEmail: string | null }) =>
    row.customerMembershipId
      ? `member:${row.customerMembershipId}`
      : row.guestEmail
        ? `guest:${row.guestEmail.toLowerCase()}`
        : null;
  const prior = new Set(history.map(identity));
  const present = new Set(customers.map(identity).filter((key): key is string => key !== null));
  const returningCustomers = [...present].filter((key) => prior.has(key)).length;
  const byStatus = statusSchema.options.map((status) => ({
    status,
    count: groups
      .filter((row) => row.status === status)
      .reduce((sum, row) => sum + row._count._all, 0),
  }));
  const counts = Object.fromEntries(byStatus.map((row) => [row.status, row.count]));
  const outcomes = counts.COMPLETED! + counts.NO_SHOW!;
  const active = groups.filter((row) => row.status !== 'CANCELLED');
  const bookingCount = active.reduce((sum, row) => sum + row._count._all, 0);
  const days = new Map(range.dates.map((date) => [date, 0]));
  for (const row of receipts)
    if (row.paidAt) {
      const date = DateTime.fromJSDate(row.paidAt).setZone(timezone).toISODate()!;
      days.set(date, (days.get(date) ?? 0) + (row._sum.totalMinor ?? 0));
    }
  const heatmap = Array.from({ length: 168 }, (_, index) => ({
    weekday: Math.floor(index / 24),
    hour: index % 24,
    count: 0,
  }));
  const top = new Map<string, number>();
  for (const row of active) {
    const local = DateTime.fromJSDate(row.startsAt).setZone(timezone);
    heatmap[(local.weekday % 7) * 24 + local.hour]!.count += row._count._all;
    top.set(row.serviceId, (top.get(row.serviceId) ?? 0) + row._count._all);
  }
  return {
    from: filter.from,
    to: filter.to,
    kpis: {
      revenueMinor: [...days.values()].reduce((sum, value) => sum + value, 0),
      appointments: groups.reduce((sum, row) => sum + row._count._all, 0),
      completionRate: outcomes ? (counts.COMPLETED! / outcomes) * 100 : 0,
      noShowRate: outcomes ? (counts.NO_SHOW! / outcomes) * 100 : 0,
      newCustomers: present.size - returningCustomers,
      returningCustomers,
      unidentifiedBookings: customers
        .filter((row) => !identity(row))
        .reduce((sum, row) => sum + row._count._all, 0),
      averageBookingValueMinor: bookingCount
        ? active.reduce((sum, row) => sum + (row._sum.priceMinor ?? 0), 0) / bookingCount
        : 0,
    },
    revenueByDay: [...days].map(([date, revenueMinor]) => ({ date, revenueMinor })),
    byStatus,
    heatmap,
    topServices: [...top]
      .map(([id, count]) => ({
        id,
        count,
        name: services.find((service) => service.id === id)?.name ?? 'Archived service',
      }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
      .slice(0, 10),
    utilization: staff
      .map((person) => ({
        id: person.id,
        name: person.displayName,
        ...utilization(
          range.dates,
          timezone,
          person.hours,
          person.breaks,
          timeOff
            .filter((row) => !row.staffProfileId || row.staffProfileId === person.id)
            .map((row) => ({ start: +row.startsAt, end: +row.endsAt })),
          groups
            .filter(
              (row) =>
                row.staffProfileId === person.id &&
                ['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(row.status),
            )
            .map((row) => ({ start: +row.startsAt, end: +row.endsAt })),
        ),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
export async function analyticsReport(db: TenantDb, actor: Actor, input: ReportFilter) {
  const { tenant, filter, range } = await reportContext(db, actor, input);
  let key: string | undefined;
  try {
    const version = (await redis.get(`analytics-version:${actor.tenantId}`)) ?? '0';
    key = `analytics:${actor.tenantId}:${version}:${createHash('sha256')
      .update(JSON.stringify({ filter, timezone: tenant.timezone }))
      .digest('hex')}`;
    const cached = await redis.get(key);
    if (cached) return analyticsReportSchema.parse(JSON.parse(cached));
  } catch (err) {
    key = undefined;
    logger.warn({ err }, 'Analytics cache unavailable');
  }
  const result = await db.$transaction(
    async (tx) => ({
      timezone: tenant.timezone,
      currency: filter.currency,
      filters: filter,
      generatedAt: new Date().toISOString(),
      current: await period(tx, filter, tenant.timezone),
      previous: await period(tx, { ...filter, ...range.previous }, tenant.timezone),
    }),
    { ...transactionOptions, isolationLevel: 'RepeatableRead' },
  );
  const report = analyticsReportSchema.parse(result);
  if (key)
    try {
      await redis.set(key, JSON.stringify(report), 'EX', 300);
    } catch (err) {
      logger.warn({ err }, 'Analytics cache write failed');
    }
  return report;
}
