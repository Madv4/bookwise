import type { TenantDb } from '@bookwise/db';
import { ForbiddenError, NotFoundError, type Actor } from '@bookwise/shared';
type Scope = { db: TenantDb; actor: Actor };
type PageInput = { cursor?: string | undefined; limit: number };
function cursor(input: PageInput) {
  return {
    take: input.limit + 1,
    orderBy: { id: 'asc' as const },
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  };
}
function page<T extends { id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
}
export async function listServices({ db }: Scope, input: PageInput) {
  return page(
    await db.service.findMany({ where: { deletedAt: null }, ...cursor(input) }),
    input.limit,
  );
}
export async function getService({ db }: Scope, id: string) {
  const row = await db.service.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw new NotFoundError();
  return row;
}
export async function listStaff({ db }: Scope, input: PageInput) {
  return page(
    await db.staffProfile.findMany({ where: { deletedAt: null }, ...cursor(input) }),
    input.limit,
  );
}
export async function getSchedule({ db, actor }: Scope, staffProfileId: string) {
  if (actor.role !== 'ADMIN' && (actor.role !== 'STAFF' || actor.staffProfileId !== staffProfileId))
    throw new ForbiddenError();
  if (!(await db.staffProfile.findFirst({ where: { id: staffProfileId, deletedAt: null } })))
    throw new NotFoundError();
  const [hours, breaks] = await Promise.all([
    db.workingHours.findMany({
      where: { staffProfileId },
      orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
    }),
    db.breakTime.findMany({
      where: { staffProfileId },
      orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
    }),
  ]);
  const shiftDto = ({
    weekday,
    startTime,
    endTime,
  }: {
    weekday: number;
    startTime: string;
    endTime: string;
  }) => ({ weekday, startTime, endTime });
  return { hours: hours.map(shiftDto), breaks: breaks.map(shiftDto) };
}
export async function listTimeOff({ db, actor }: Scope, input: PageInput) {
  if (actor.role === 'CUSTOMER') throw new ForbiddenError();
  return page(
    await db.timeOff.findMany({
      where:
        actor.role === 'ADMIN'
          ? {}
          : { OR: [{ staffProfileId: actor.staffProfileId ?? '' }, { staffProfileId: null }] },
      ...cursor(input),
    }),
    input.limit,
  );
}
export async function getSettings({ db, actor }: Scope) {
  const tenant = await db.tenant.findUnique({ where: { id: actor.tenantId } });
  if (!tenant) throw new NotFoundError();
  return tenant;
}
export async function listAudit({ db }: Scope, input: PageInput) {
  return page(await db.auditLog.findMany(cursor(input)), input.limit);
}
