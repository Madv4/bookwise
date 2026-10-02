import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireFeature, webhookUrl } from '@bookwise/db';
import {
  apiKeyInputSchema,
  apiKeySchema,
  newApiKeySchema,
  webhookInputSchema,
  webhookEndpointSchema,
  newWebhookSchema,
  webhookDeliverySchema,
  webhookEventNameSchema,
  paginationSchema,
  pageSchema,
  idSchema,
  NotFoundError,
  ConflictError,
} from '@bookwise/shared';
import { adminProcedure, router } from '../../trpc.js';
import { env } from '../../config.js';
const idInput = z.object({ id: idSchema }).strict();
const ok = z.object({ ok: z.literal(true) });
export const apiKeyRouter = router({
  list: adminProcedure
    .input(paginationSchema.strict())
    .output(pageSchema(apiKeySchema))
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.apiKey.findMany({
        where: input.cursor ? { id: { gt: input.cursor } } : {},
        orderBy: { id: 'asc' },
        take: input.limit + 1,
      });
      return {
        items: rows.slice(0, input.limit).map((row) => apiKeySchema.parse(row)),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
      };
    }),
  create: adminProcedure
    .input(apiKeyInputSchema)
    .output(newApiKeySchema)
    .mutation(async ({ ctx, input }) => {
      const key = 'bw_' + randomBytes(32).toString('base64url');
      const record = await ctx.db.$transaction(async (tx) => {
        await requireFeature(tx, ctx.actor.tenantId, 'api');
        const row = await tx.apiKey.create({
          data: {
            ...input,
            tenantId: ctx.actor.tenantId,
            prefix: key.slice(0, 12),
            keyHash: createHash('sha256').update(key).digest('hex'),
            createdByMembershipId: ctx.actor.id,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: ctx.actor.tenantId,
            actorMembershipId: ctx.actor.id,
            action: 'api-key.created',
            entityType: 'ApiKey',
            entityId: row.id,
            metadata: { scopes: input.scopes },
          },
        });
        return apiKeySchema.parse(row);
      });
      return { key, record };
    }),
  revoke: adminProcedure
    .input(idInput)
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.$transaction(async (tx) => {
        const row = await tx.apiKey.findUnique({ where: { id: input.id } });
        if (!row) throw new NotFoundError();
        if (row.revokedAt) return;
        await tx.apiKey.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
        await tx.auditLog.create({
          data: {
            tenantId: ctx.actor.tenantId,
            actorMembershipId: ctx.actor.id,
            action: 'api-key.revoked',
            entityType: 'ApiKey',
            entityId: row.id,
            metadata: {},
          },
        });
      });
      return { ok: true as const };
    }),
});
export const webhookEndpointRouter = router({
  list: adminProcedure
    .input(paginationSchema.strict())
    .output(pageSchema(webhookEndpointSchema))
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.webhookEndpoint.findMany({
        where: input.cursor ? { id: { gt: input.cursor } } : {},
        orderBy: { id: 'asc' },
        take: input.limit + 1,
      });
      return {
        items: rows.slice(0, input.limit).map((row) => webhookEndpointSchema.parse(row)),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
      };
    }),
  create: adminProcedure
    .input(webhookInputSchema)
    .output(newWebhookSchema)
    .mutation(async ({ ctx, input }) => {
      await requireFeature(ctx.db, ctx.actor.tenantId, 'webhooks');
      const secret = randomBytes(32).toString('base64url');
      const record = await ctx.db.webhookEndpoint.create({
        data: {
          tenantId: ctx.actor.tenantId,
          url: webhookUrl(input.url, env.WEBHOOK_ALLOWED_ORIGINS),
          events: input.events,
          secret,
        },
      });
      return { secret, record: webhookEndpointSchema.parse(record) };
    }),
  setActive: adminProcedure
    .input(idInput.extend({ isActive: z.boolean() }))
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      if (!(await ctx.db.webhookEndpoint.findUnique({ where: { id: input.id } })))
        throw new NotFoundError();
      if (input.isActive) await requireFeature(ctx.db, ctx.actor.tenantId, 'webhooks');
      await ctx.db.webhookEndpoint.update({
        where: { id: input.id },
        data: { isActive: input.isActive },
      });
      return { ok: true as const };
    }),
  test: adminProcedure
    .input(idInput.extend({ event: webhookEventNameSchema }))
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.$transaction(async (tx) => {
        const endpoint = await tx.webhookEndpoint.findUnique({ where: { id: input.id } });
        if (!endpoint) throw new NotFoundError();
        await requireFeature(tx, ctx.actor.tenantId, 'webhooks');
        if (!endpoint.isActive || !endpoint.events.includes(input.event))
          throw new ConflictError(
            'WEBHOOK_DISABLED',
            'Enable the endpoint and subscribe to this event first',
          );
        const id = randomUUID();
        await tx.webhookDelivery.create({
          data: {
            id,
            tenantId: ctx.actor.tenantId,
            endpointId: endpoint.id,
            event: input.event,
            payload: {
              id,
              event: input.event,
              test: true,
              occurredAt: new Date().toISOString(),
              data: {},
            },
          },
        });
        await tx.outbox.create({
          data: {
            tenantId: ctx.actor.tenantId,
            queue: 'webhooks',
            jobId: `delivery-${id}`,
            payload: { deliveryId: id, event: input.event },
          },
        });
      });
      return { ok: true as const };
    }),
  deliveries: adminProcedure
    .input(paginationSchema.extend({ endpointId: idSchema }).strict())
    .output(pageSchema(webhookDeliverySchema))
    .query(async ({ ctx, input }) => {
      if (!(await ctx.db.webhookEndpoint.findUnique({ where: { id: input.endpointId } })))
        throw new NotFoundError();
      const rows = await ctx.db.webhookDelivery.findMany({
        where: {
          endpointId: input.endpointId,
          ...(input.cursor ? { id: { lt: input.cursor } } : {}),
        },
        orderBy: { id: 'desc' },
        take: input.limit + 1,
      });
      return {
        items: rows.slice(0, input.limit).map((row) => webhookDeliverySchema.parse(row)),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
      };
    }),
  retry: adminProcedure
    .input(idInput)
    .output(ok)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.$transaction(async (tx) => {
        const delivery = await tx.webhookDelivery.findUnique({
          where: { id: input.id },
          include: { endpoint: true },
        });
        if (!delivery) throw new NotFoundError();
        await requireFeature(tx, ctx.actor.tenantId, 'webhooks');
        if (!delivery.endpoint.isActive)
          throw new ConflictError('WEBHOOK_DISABLED', 'Enable the endpoint before retrying');
        const claimed = await tx.webhookDelivery.updateMany({
          where: { id: delivery.id, status: { in: ['FAILED', 'SKIPPED'] }, nextRetryAt: null },
          data: { status: 'QUEUED', attempts: 0, lastResponseCode: null },
        });
        if (!claimed.count)
          throw new ConflictError(
            'DELIVERY_PENDING',
            'Only exhausted or skipped deliveries can be retried',
          );
        await tx.outbox.create({
          data: {
            tenantId: ctx.actor.tenantId,
            queue: 'webhooks',
            jobId: `retry-${delivery.id}-${randomUUID()}`,
            payload: { deliveryId: delivery.id, event: delivery.event },
          },
        });
      });
      return { ok: true as const };
    }),
});
