import { z } from 'zod';
import { paginationSchema, statusSchema, type Actor } from '@bookwise/shared';
import type { TenantDb } from '@bookwise/db';
export const appointmentListInput = paginationSchema.extend({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  status: statusSchema.optional(),
  search: z.string().max(120).optional(),
  sort: z.enum(['asc', 'desc']).default('asc'),
});
// Calendar and list share one bounded query; never fetch relations per appointment.
export async function listAppointments(
  db: TenantDb,
  actor: Actor,
  input: z.infer<typeof appointmentListInput>,
) {
  const roleFilter =
    actor.role === 'ADMIN'
      ? {}
      : actor.role === 'STAFF'
        ? { staffProfileId: actor.staffProfileId ?? '00000000-0000-4000-8000-000000000000' }
        : { customerMembershipId: actor.id };
  const rows = await db.appointment.findMany({
    where: {
      ...roleFilter,
      ...(input.status ? { status: input.status } : {}),
      ...(input.from || input.to
        ? {
            startsAt: {
              ...(input.from ? { gte: new Date(input.from) } : {}),
              ...(input.to ? { lt: new Date(input.to) } : {}),
            },
          }
        : {}),
      ...(input.search
        ? { guestName: { contains: input.search, mode: 'insensitive' as const } }
        : {}),
    },
    orderBy: [{ startsAt: input.sort }, { id: input.sort }],
    take: input.limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const items = rows.slice(0, input.limit);
  return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
}
