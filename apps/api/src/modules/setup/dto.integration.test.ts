import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { rawDb } from '@bookwise/db';
import { appRouter } from '../../router.js';
import type { Context } from '../../trpc.js';
import { redis } from '../../config.js';

// Unscoped fixture setup creates one isolated tenant; all assertions use real procedures.
const tenantId = randomUUID(),
  userId = randomUUID(),
  membershipId = randomUUID(),
  staffId = randomUUID();
const caller = appRouter.createCaller({
  identity: { userId, actor: { id: membershipId, tenantId, role: 'ADMIN', isActive: true } },
  ip: `dto-${tenantId}`,
  requestId: randomUUID(),
  res: {},
} as Context);
beforeAll(async () => {
  await rawDb.tenant.create({
    data: { id: tenantId, name: 'DTO fixture', slug: `dto-${tenantId}`, businessType: 'OTHER' },
  });
  await rawDb.user.create({
    data: { id: userId, name: 'DTO admin', email: `${userId}@test.local` },
  });
  await rawDb.membership.create({ data: { id: membershipId, tenantId, userId, role: 'ADMIN' } });
  await rawDb.staffProfile.create({
    data: { id: staffId, tenantId, membershipId, displayName: 'DTO staff' },
  });
});
afterAll(async () => {
  await rawDb.outbox.deleteMany({ where: { tenantId } });
  await rawDb.auditLog.deleteMany({ where: { tenantId } });
  await rawDb.workingHours.deleteMany({ where: { tenantId } });
  await rawDb.breakTime.deleteMany({ where: { tenantId } });
  await rawDb.staffService.deleteMany({ where: { tenantId } });
  await rawDb.service.deleteMany({ where: { tenantId } });
  await rawDb.staffProfile.deleteMany({ where: { tenantId } });
  await rawDb.membership.deleteMany({ where: { tenantId } });
  await rawDb.user.deleteMany({ where: { id: userId } });
  await rawDb.tenant.deleteMany({ where: { id: tenantId } });
  await rawDb.$disconnect();
  redis.disconnect();
});
it('returns service DTOs on create, update, get, admin list and public list', async () => {
  const input = {
    name: 'Consultation',
    description: 'A service',
    durationMinutes: 30,
    priceMinor: 100,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    currency: 'INR',
    isActive: true,
  };
  const created = await caller.service.create(input);
  const updated = await caller.service.update({
    ...input,
    id: created.id,
    name: 'Updated service',
  });
  await caller.staff.assignService({
    staffProfileId: staffId,
    serviceId: created.id,
    priceOverrideMinor: null,
    durationOverrideMinutes: null,
  });
  const get = await caller.service.get({ id: created.id });
  const list = await caller.service.list({ limit: 25 });
  const publicList = await caller.service.publicList({ slug: `dto-${tenantId}`, limit: 25 });
  for (const dto of [created, updated, get, ...list.items, ...publicList.items]) {
    expect(dto).not.toHaveProperty('createdAt');
    expect(dto).not.toHaveProperty('updatedAt');
  }
  expect(publicList.items).toHaveLength(1);
});
it('round-trips tenant settings without leaking persistence fields', async () => {
  const settings = await caller.tenant.settings({});
  const { id: _id, slug: _slug, ...input } = settings;
  expect(_id).toBe(tenantId);
  expect(_slug).toBe(`dto-${tenantId}`);
  const updated = await caller.tenant.updateSettings({ ...input, name: 'Edited settings' });
  for (const dto of [settings, updated])
    for (const field of ['businessType', 'logoUrl', 'deletedAt', 'createdAt', 'updatedAt'])
      expect(dto).not.toHaveProperty(field);
  expect(updated.name).toBe('Edited settings');
});
it('maps persisted working hours and breaks to strict shift DTOs', async () => {
  const hours = [{ weekday: 1, startTime: '09:00', endTime: '17:00' }];
  const breaks = [{ weekday: 1, startTime: '12:00', endTime: '13:00' }];
  await caller.availability.saveSchedule({ staffProfileId: staffId, hours, breaks });
  expect(await caller.availability.schedule({ staffProfileId: staffId })).toEqual({
    hours,
    breaks,
  });
});
