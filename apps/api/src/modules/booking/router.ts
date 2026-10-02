import { assertStaffWritable } from '@bookwise/db';
import { z } from 'zod';
import {
  appointmentSchema,
  availabilityInputSchema,
  bookingInputSchema,
  bookingResultSchema,
  cancelInputSchema,
  rescheduleInputSchema,
  slotSchema,
  slugSchema,
  idSchema,
  statusSchema,
  paginationSchema,
  pageSchema,
  can,
  ForbiddenError,
  NotFoundError,
} from '@bookwise/shared';
import { router, publicProcedure, tenantProcedure } from '../../trpc.js';
import { publicScope } from '../auth/public-tenant.js';
import { available, createBooking } from './service.js';
import { getAppointment, cancelBooking, rescheduleBooking, changeStatus } from './manage.js';
const tokenInput = z
  .object({ slug: slugSchema, id: idSchema, token: z.string().min(32).max(128) })
  .strict();
const scopeFor = (ctx: {
  db: Parameters<typeof available>[0]['db'];
  actor: Parameters<typeof available>[0]['actor'];
}) => ({ db: ctx.db, tenantId: ctx.actor!.tenantId, actor: ctx.actor });
export const bookingAvailabilityProcedures = {
  slots: tenantProcedure
    .input(availabilityInputSchema)
    .output(z.array(slotSchema))
    .query(({ ctx, input }) => available(scopeFor(ctx), input)),
  publicSlots: publicProcedure
    .input(z.object({ slug: slugSchema, search: availabilityInputSchema }).strict())
    .output(z.array(slotSchema))
    .query(async ({ input }) => available(await publicScope(input.slug), input.search)),
};
export const appointmentRouter = router({
  book: tenantProcedure
    .input(bookingInputSchema)
    .output(bookingResultSchema)
    .mutation(({ ctx, input }) => createBooking(scopeFor(ctx), input)),
  publicBook: publicProcedure
    .input(z.object({ slug: slugSchema, booking: bookingInputSchema }).strict())
    .output(bookingResultSchema)
    .mutation(async ({ input }) => createBooking(await publicScope(input.slug), input.booking)),
  get: tenantProcedure
    .input(z.object({ id: idSchema }).strict())
    .output(appointmentSchema)
    .query(({ ctx, input }) => getAppointment(scopeFor(ctx), input.id)),
  manage: publicProcedure
    .input(tokenInput)
    .output(appointmentSchema)
    .query(async ({ input }) =>
      getAppointment(await publicScope(input.slug), input.id, input.token),
    ),
  cancel: tenantProcedure
    .input(cancelInputSchema)
    .output(appointmentSchema)
    .mutation(({ ctx, input }) => cancelBooking(scopeFor(ctx), input.id, input.reason)),
  publicCancel: publicProcedure
    .input(tokenInput.extend({ reason: z.string().trim().min(1).max(500) }))
    .output(appointmentSchema)
    .mutation(async ({ input }) =>
      cancelBooking(await publicScope(input.slug), input.id, input.reason, input.token),
    ),
  reschedule: tenantProcedure
    .input(rescheduleInputSchema)
    .output(appointmentSchema)
    .mutation(({ ctx, input }) =>
      rescheduleBooking(scopeFor(ctx), input.id, input.startsAt, input.staffProfileId),
    ),
  publicReschedule: publicProcedure
    .input(
      tokenInput.extend({
        startsAt: z.string().datetime({ offset: true }),
        staffProfileId: z.union([idSchema, z.literal('ANY')]),
      }),
    )
    .output(appointmentSchema)
    .mutation(async ({ input }) =>
      rescheduleBooking(
        await publicScope(input.slug),
        input.id,
        input.startsAt,
        input.staffProfileId,
        input.token,
      ),
    ),
  status: tenantProcedure
    .input(z.object({ id: idSchema, status: statusSchema }).strict())
    .output(appointmentSchema)
    .mutation(({ ctx, input }) => changeStatus(scopeFor(ctx), input.id, input.status)),
  privateNote: tenantProcedure
    .input(z.object({ id: idSchema, note: z.string().max(5000) }).strict())
    .output(z.object({ ok: z.literal(true) }))
    .mutation(async ({ ctx, input }) => {
      const row = await ctx.db.appointment.findUnique({ where: { id: input.id } });
      if (!row) throw new NotFoundError();
      if (!can(ctx.actor, 'appointment:private-note', row)) throw new ForbiddenError();
      await assertStaffWritable(ctx.db, ctx.actor.tenantId, row.staffProfileId);
      await ctx.db.appointment.update({
        where: { id: input.id },
        data: { privateNotes: input.note },
      });
      return { ok: true as const };
    }),
  list: tenantProcedure
    .input(
      paginationSchema.extend({
        from: z.string().datetime({ offset: true }).optional(),
        to: z.string().datetime({ offset: true }).optional(),
        status: statusSchema.optional(),
        search: z.string().max(120).optional(),
        sort: z.enum(['asc', 'desc']).default('asc'),
      }),
    )
    .output(pageSchema(appointmentSchema))
    .query(async ({ ctx, input }) => {
      const roleFilter =
        ctx.actor.role === 'ADMIN'
          ? {}
          : ctx.actor.role === 'STAFF'
            ? { staffProfileId: ctx.actor.staffProfileId ?? '00000000-0000-4000-8000-000000000000' }
            : { customerMembershipId: ctx.actor.id };
      const rows = await ctx.db.appointment.findMany({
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
    }),
});
