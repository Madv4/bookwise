import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';
// Test harness intentionally bypasses services to verify PostgreSQL itself.
const db = new PrismaClient();
const tenantId = randomUUID();
const userId = randomUUID();
const membershipId = randomUUID();
const staffId = randomUUID();
const serviceId = randomUUID();
beforeAll(async () => {
  await db.tenant.create({
    data: {
      id: tenantId,
      name: 'Constraint test',
      slug: `test-${tenantId}`,
      businessType: 'OTHER',
    },
  });
  await db.user.create({ data: { id: userId, email: `${userId}@test.local`, name: 'Tester' } });
  await db.membership.create({ data: { id: membershipId, tenantId, userId, role: 'ADMIN' } });
  await db.staffProfile.create({
    data: { id: staffId, tenantId, membershipId, displayName: 'Tester' },
  });
  await db.service.create({
    data: { id: serviceId, tenantId, name: 'Test', durationMinutes: 30, priceMinor: 100 },
  });
});
afterAll(async () => {
  await db.appointment.deleteMany({ where: { tenantId } });
  await db.staffProfile.deleteMany({ where: { tenantId } });
  await db.service.deleteMany({ where: { tenantId } });
  await db.membership.deleteMany({ where: { tenantId } });
  await db.user.deleteMany({ where: { id: userId } });
  await db.tenant.deleteMany({ where: { id: tenantId } });
  await db.$disconnect();
});
async function directInsert(start: Date, end: Date) {
  return db.$executeRaw`INSERT INTO "Appointment" (id, "tenantId", "staffProfileId", "serviceId", "guestName", "guestEmail", "startsAt", "endsAt", "blockStartsAt", "blockEndsAt", status, "priceMinor", "durationMinutes", "publicToken", "createdAt", "updatedAt") VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${staffId}::uuid, ${serviceId}::uuid, 'Guest', 'guest@test.local', ${start}, ${end}, ${start}, ${end}, 'CONFIRMED', 100, 30, ${randomUUID()}, NOW(), NOW())`;
}
it('rejects overlapping raw SQL inserts but permits adjacency', async () => {
  await directInsert(new Date('2026-10-05T09:00Z'), new Date('2026-10-05T09:30Z'));
  await expect(
    directInsert(new Date('2026-10-05T09:15Z'), new Date('2026-10-05T09:45Z')),
  ).rejects.toMatchObject({ meta: { code: '23P01' } });
  await expect(
    directInsert(new Date('2026-10-05T09:30Z'), new Date('2026-10-05T10:00Z')),
  ).resolves.toBe(1);
});
it('permits exactly one of twenty concurrent SQL contenders', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, () =>
      directInsert(new Date('2026-10-06T09:00Z'), new Date('2026-10-06T09:30Z')),
    ),
  );
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  const rejected = results.filter((result) => result.status === 'rejected');
  expect(rejected).toHaveLength(19);
  for (const result of rejected) expect(result.reason).toMatchObject({ meta: { code: '23P01' } });
});
