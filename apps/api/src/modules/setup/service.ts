import { randomUUID } from 'node:crypto';
import { assertStaffWritable, type TenantDb } from '@bookwise/db';
import {
  can,
  ForbiddenError,
  NotFoundError,
  serviceInputSchema,
  staffUpdateSchema,
  scheduleInputSchema,
  timeOffInputSchema,
  settingsInputSchema,
  assignmentSchema,
  type Actor,
} from '@bookwise/shared';
import type { z } from 'zod';
import { logger, redis } from '../../config.js';
type Scope = { db: TenantDb; actor: Actor };
function requireAdmin(actor: Actor) {
  if (actor.role !== 'ADMIN') throw new ForbiddenError();
}
async function invalidate(tenantId: string) {
  try {
    await redis.incr(`availability-version:${tenantId}`);
    await redis.incr(`analytics-version:${tenantId}`);
  } catch (err) {
    logger.error({ err, tenantId }, 'Availability invalidation failed; cache TTL limits staleness');
  }
}
function audit(actor: Actor, action: string, entityType: string, entityId: string) {
  return {
    tenantId: actor.tenantId,
    actorMembershipId: actor.id,
    action,
    entityType,
    entityId,
    metadata: {},
  };
}
export async function saveService(
  scope: Scope,
  input: z.infer<typeof serviceInputSchema>,
  id?: string,
) {
  requireAdmin(scope.actor);
  const data = serviceInputSchema.parse(input);
  const { db, actor } = scope;
  const result = await db.$transaction(async (tx) => {
    if (id && !(await tx.service.findFirst({ where: { id, deletedAt: null } })))
      throw new NotFoundError();
    const row = id
      ? await tx.service.update({
          where: { id },
          data: { ...data, description: data.description ?? null },
        })
      : await tx.service.create({
          data: { ...data, description: data.description ?? null, tenantId: actor.tenantId },
        });
    await tx.auditLog.create({
      data: audit(actor, id ? 'service.updated' : 'service.created', 'Service', row.id),
    });
    return row;
  });
  await invalidate(actor.tenantId);
  return result;
}
export async function archiveService({ db, actor }: Scope, id: string) {
  requireAdmin(actor);
  await db.$transaction(async (tx) => {
    if (!(await tx.service.findFirst({ where: { id, deletedAt: null } })))
      throw new NotFoundError();
    await tx.service.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    await tx.auditLog.create({ data: audit(actor, 'service.archived', 'Service', id) });
  });
  await invalidate(actor.tenantId);
  return { ok: true as const };
}
export async function saveStaff({ db, actor }: Scope, input: z.infer<typeof staffUpdateSchema>) {
  requireAdmin(actor);
  const { id, ...data } = staffUpdateSchema.parse(input);
  const result = await db.$transaction(async (tx) => {
    if (!(await tx.staffProfile.findFirst({ where: { id, deletedAt: null } })))
      throw new NotFoundError();
    await assertStaffWritable(tx, actor.tenantId, id);
    const row = await tx.staffProfile.update({ where: { id }, data });
    await tx.auditLog.create({ data: audit(actor, 'staff.updated', 'StaffProfile', id) });
    return row;
  });
  await invalidate(actor.tenantId);
  return result;
}
export async function deactivateStaff({ db, actor }: Scope, id: string) {
  requireAdmin(actor);
  await db.$transaction(async (tx) => {
    const row = await tx.staffProfile.findFirst({
      where: { id, deletedAt: null },
      include: { membership: true },
    });
    if (!row) throw new NotFoundError();
    if (row.membership.role === 'ADMIN') throw new ForbiddenError();
    await tx.staffProfile.update({
      where: { id },
      data: { deletedAt: new Date(), isBookable: false },
    });
    await tx.membership.update({ where: { id: row.membershipId }, data: { isActive: false } });
    await tx.auditLog.create({ data: audit(actor, 'staff.deactivated', 'StaffProfile', id) });
  });
  await invalidate(actor.tenantId);
  return { ok: true as const };
}
export async function assignService({ db, actor }: Scope, input: z.infer<typeof assignmentSchema>) {
  requireAdmin(actor);
  const data = assignmentSchema.parse(input);
  await db.$transaction(async (tx) => {
    if (
      !(await tx.staffProfile.findFirst({ where: { id: data.staffProfileId, deletedAt: null } })) ||
      !(await tx.service.findFirst({ where: { id: data.serviceId, deletedAt: null } }))
    )
      throw new NotFoundError();
    await assertStaffWritable(tx, actor.tenantId, data.staffProfileId);
    await tx.staffService.upsert({
      where: {
        staffProfileId_serviceId: {
          staffProfileId: data.staffProfileId,
          serviceId: data.serviceId,
        },
      },
      create: { ...data, tenantId: actor.tenantId },
      update: {
        priceOverrideMinor: data.priceOverrideMinor,
        durationOverrideMinutes: data.durationOverrideMinutes,
      },
    });
    await tx.auditLog.create({
      data: audit(actor, 'staff.service-assigned', 'StaffProfile', data.staffProfileId),
    });
  });
  await invalidate(actor.tenantId);
  return { ok: true as const };
}
export async function saveSchedule(
  { db, actor }: Scope,
  input: z.infer<typeof scheduleInputSchema>,
) {
  const data = scheduleInputSchema.parse(input);
  if (
    !can(actor, 'hours:manage', { tenantId: actor.tenantId, staffProfileId: data.staffProfileId })
  )
    throw new ForbiddenError();
  await db.$transaction(
    async (tx) => {
      if (
        !(await tx.staffProfile.findFirst({ where: { id: data.staffProfileId, deletedAt: null } }))
      )
        throw new NotFoundError();
      await assertStaffWritable(tx, actor.tenantId, data.staffProfileId);
      await tx.workingHours.deleteMany({ where: { staffProfileId: data.staffProfileId } });
      await tx.breakTime.deleteMany({ where: { staffProfileId: data.staffProfileId } });
      if (data.hours.length)
        await tx.workingHours.createMany({
          data: data.hours.map((row) => ({
            ...row,
            tenantId: actor.tenantId,
            staffProfileId: data.staffProfileId,
          })),
        });
      if (data.breaks.length)
        await tx.breakTime.createMany({
          data: data.breaks.map((row) => ({
            ...row,
            tenantId: actor.tenantId,
            staffProfileId: data.staffProfileId,
          })),
        });
      await tx.auditLog.create({
        data: audit(actor, 'staff.hours-updated', 'StaffProfile', data.staffProfileId),
      });
    },
    { isolationLevel: 'Serializable' },
  );
  await invalidate(actor.tenantId);
  return { ok: true as const };
}
export async function addTimeOff({ db, actor }: Scope, input: z.infer<typeof timeOffInputSchema>) {
  const data = timeOffInputSchema.parse(input);
  if (data.staffProfileId === null) requireAdmin(actor);
  else if (
    !can(actor, 'hours:manage', { tenantId: actor.tenantId, staffProfileId: data.staffProfileId })
  )
    throw new ForbiddenError();
  const row = await db.$transaction(async (tx) => {
    if (
      data.staffProfileId &&
      !(await tx.staffProfile.findFirst({ where: { id: data.staffProfileId, deletedAt: null } }))
    )
      throw new NotFoundError();
    if (data.staffProfileId) await assertStaffWritable(tx, actor.tenantId, data.staffProfileId);
    const row = await tx.timeOff.create({
      data: {
        tenantId: actor.tenantId,
        staffProfileId: data.staffProfileId,
        startsAt: new Date(data.startsAt),
        endsAt: new Date(data.endsAt),
        reason: data.reason ?? null,
      },
    });
    await tx.auditLog.create({ data: audit(actor, 'time-off.created', 'TimeOff', row.id) });
    return row;
  });
  await invalidate(actor.tenantId);
  return row;
}
export async function removeTimeOff({ db, actor }: Scope, id: string) {
  await db.$transaction(async (tx) => {
    const row = await tx.timeOff.findUnique({ where: { id } });
    if (!row) throw new NotFoundError();
    if (row.staffProfileId === null) requireAdmin(actor);
    else if (
      !can(actor, 'hours:manage', { tenantId: actor.tenantId, staffProfileId: row.staffProfileId })
    )
      throw new ForbiddenError();
    if (row.staffProfileId) await assertStaffWritable(tx, actor.tenantId, row.staffProfileId);
    await tx.timeOff.delete({ where: { id } });
    await tx.auditLog.create({ data: audit(actor, 'time-off.deleted', 'TimeOff', id) });
  });
  await invalidate(actor.tenantId);
  return { ok: true as const };
}
export async function saveSettings(
  { db, actor }: Scope,
  input: z.infer<typeof settingsInputSchema>,
) {
  requireAdmin(actor);
  const data = settingsInputSchema.parse(input);
  const row = await db.$transaction(async (tx) => {
    const tenant = await tx.tenant.update({ where: { id: actor.tenantId }, data });
    await tx.auditLog.create({
      data: audit(actor, 'tenant.settings-updated', 'Tenant', actor.tenantId),
    });
    await tx.outbox.create({
      data: {
        tenantId: actor.tenantId,
        queue: 'maintenance',
        jobId: `invalidate-${randomUUID()}`,
        payload: { kind: 'invalidate', tenantId: actor.tenantId },
      },
    });
    return tenant;
  });
  await invalidate(actor.tenantId);
  return row;
}
