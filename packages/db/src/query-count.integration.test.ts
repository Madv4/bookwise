import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getTenantDb } from '@bookwise/db';
import {
  listAppointments,
  appointmentListInput,
} from '../../../apps/api/src/modules/booking/list.js';
// Instrumented raw client is test infrastructure; production list always receives a scoped client.
const db = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
let queries = 0;
db.$on('query', () => {
  queries++;
});
const tenantId = randomUUID(),
  userId = randomUUID(),
  memberId = randomUUID(),
  staffId = randomUUID(),
  serviceId = randomUUID();
const actor = { id: memberId, tenantId, role: 'ADMIN' as const, isActive: true };
const scoped = getTenantDb(tenantId, db);
beforeAll(async () => {
  await db.tenant.create({
    data: {
      id: tenantId,
      name: 'Query fixture',
      slug: 'queries-' + tenantId,
      businessType: 'OTHER',
    },
  });
  await db.user.create({ data: { id: userId, email: userId + '@example.test', name: 'Test' } });
  await db.membership.create({ data: { id: memberId, userId, tenantId, role: 'ADMIN' } });
  await db.staffProfile.create({
    data: { id: staffId, tenantId, membershipId: memberId, displayName: 'Test' },
  });
  await db.service.create({
    data: { id: serviceId, tenantId, name: 'Test', durationMinutes: 30, priceMinor: 100 },
  });
  await db.appointment.createMany({
    data: Array.from({ length: 60 }, (_, i) => {
      const start = new Date(Date.UTC(2025, 0, 1, 0, i * 60)),
        end = new Date(+start + 1800000);
      return {
        tenantId,
        staffProfileId: staffId,
        serviceId,
        status: 'COMPLETED' as const,
        guestName: 'Guest ' + i,
        guestEmail: 'guest@example.test',
        startsAt: start,
        endsAt: end,
        blockStartsAt: start,
        blockEndsAt: end,
        priceMinor: 100,
        durationMinutes: 30,
        publicToken: randomUUID(),
      };
    }),
  });
});
for (const calendar of [false, true])
  it(
    (calendar ? 'calendar date range' : 'appointments list') +
      ' uses one SQL query for 1 or 50 rows and cursor pages',
    async () => {
      for (const limit of [1, 50]) {
        const input = appointmentListInput.parse({
          limit,
          ...(calendar ? { from: '2025-01-01T00:00:00Z', to: '2025-01-10T00:00:00Z' } : {}),
        });
        queries = 0;
        const first = await listAppointments(scoped, actor, input);
        expect(first.items).toHaveLength(limit);
        expect(queries).toBe(1);
        queries = 0;
        const next = await listAppointments(scoped, actor, { ...input, cursor: first.nextCursor! });
        expect(next.items.length).toBeGreaterThan(0);
        expect(queries).toBe(1);
        expect(next.items.some((row) => row.id === first.items[0]!.id)).toBe(false);
      }
    },
  );
afterAll(async () => {
  await db.appointment.deleteMany({ where: { tenantId } });
  await db.staffProfile.deleteMany({ where: { tenantId } });
  await db.service.deleteMany({ where: { tenantId } });
  await db.membership.deleteMany({ where: { tenantId } });
  await db.user.deleteMany({ where: { id: userId } });
  await db.tenant.deleteMany({ where: { id: tenantId } });
  await db.$disconnect();
});
