import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { idSchema, paginationSchema, pageSchema, NotFoundError, ConflictError } from '@bookwise/shared';
import { adminProcedure, tenantProcedure } from '../../trpc.js';
export const notificationProcedures = {
  notifications: tenantProcedure.input(paginationSchema).output(pageSchema(z.object({ id: idSchema, title: z.string(), body: z.string(), readAt: z.date().nullable(), createdAt: z.date() }))).query(async ({ ctx, input }) => {
    const rows = await ctx.db.notification.findMany({ where: { membershipId: ctx.actor.id }, orderBy: { id: 'desc' }, take: input.limit + 1, ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}) });
    const items = rows.slice(0, input.limit); return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
  }),
  unreadCount: tenantProcedure.input(z.object({}).strict()).output(z.object({ count: z.number().int() })).query(async ({ ctx }) => ({ count: await ctx.db.notification.count({ where: { membershipId: ctx.actor.id, readAt: null } }) })),
  readNotification: tenantProcedure.input(z.object({ id: idSchema }).strict()).output(z.object({ ok: z.literal(true) })).mutation(async ({ ctx, input }) => {
    const row = await ctx.db.notification.findFirst({ where: { id: input.id, membershipId: ctx.actor.id } }); if (!row) throw new NotFoundError(); await ctx.db.notification.update({ where: { id: input.id }, data: { readAt: new Date() } }); return { ok: true as const };
  }),
  notificationLog: adminProcedure.input(paginationSchema).output(pageSchema(z.object({ id: idSchema, type: z.string(), channel: z.string(), status: z.string(), error: z.string().nullable(), sentAt: z.date().nullable(), createdAt: z.date() }))).query(async ({ ctx, input }) => {
    const rows = await ctx.db.reminderLog.findMany({ orderBy: { id: 'desc' }, take: input.limit + 1, ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}) }); const items = rows.slice(0, input.limit); return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
  }),
  retryNotification: adminProcedure.input(z.object({ id: idSchema }).strict()).output(z.object({ ok: z.literal(true) })).mutation(async ({ ctx, input }) => {
    const row = await ctx.db.reminderLog.findUnique({ where: { id: input.id } }); if (!row) throw new NotFoundError(); if (row.status !== 'FAILED') throw new ConflictError('NOT_FAILED', 'Only failed notifications can be retried');
    await ctx.db.outbox.create({ data: { tenantId: ctx.actor.tenantId, queue: row.type.startsWith('REMINDER') ? 'reminders' : 'notifications', jobId: `retry-${randomUUID()}`, payload: { tenantId: ctx.actor.tenantId, kind: 'appointment', appointmentId: row.appointmentId, type: row.type } } }); return { ok: true as const };
  }),
};
