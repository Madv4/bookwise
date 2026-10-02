import { z } from 'zod';
import { DateTime } from 'luxon';
import { planAccess, writableStaffIds } from '@bookwise/db';
import {
  billingCurrentSchema,
  billingHistorySchema,
  planCatalogSchema,
  checkoutInputSchema,
  checkoutSchema,
  checkoutResultSchema,
  paginationSchema,
  idSchema,
} from '@bookwise/shared';
import { adminProcedure, router } from '../../trpc.js';
import { env } from '../../config.js';
import { SimulatedGatewayProvider } from '../mock-gateway/provider.js';
const empty = z.object({}).strict();
const ok = z.object({ ok: z.literal(true) });
export const billingRouter = router({
  current: adminProcedure
    .input(empty)
    .output(billingCurrentSchema)
    .query(async ({ ctx }) => {
      const access = await planAccess(ctx.db, ctx.actor.tenantId);
      const tenant = await ctx.db.tenant.findUniqueOrThrow({ where: { id: ctx.actor.tenantId } });
      const periodStart = DateTime.now().setZone(tenant.timezone).startOf('month').toJSDate();
      const usage = await ctx.db.usageCounter.findMany({ where: { periodStart } });
      const staff = await ctx.db.staffProfile.findMany({
        where: { deletedAt: null },
        select: { id: true },
      });
      const writable = await writableStaffIds(ctx.db, ctx.actor.tenantId);
      return {
        planKey: access.key,
        limits: access.limits,
        status: access.subscription?.status ?? 'ACTIVE',
        currentPeriodEnd: access.subscription?.currentPeriodEnd ?? null,
        cancelAtPeriodEnd: access.subscription?.cancelAtPeriodEnd ?? false,
        gatewaySubscriptionId: access.subscription?.gatewaySubscriptionId ?? null,
        periodStart,
        staffCount: staff.length,
        appointments: usage.find((x) => x.metric === 'APPOINTMENTS_CREATED')?.count ?? 0,
        apiRequests: usage.find((x) => x.metric === 'API_REQUESTS')?.count ?? 0,
        readOnlyStaffIds: writable
          ? staff.filter((x) => !writable.includes(x.id)).map((x) => x.id)
          : [],
        devTools: env.NODE_ENV !== 'production',
      };
    }),
  plans: adminProcedure
    .input(paginationSchema.strict())
    .output(planCatalogSchema)
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.plan.findMany({
        where: input.cursor ? { id: { gt: input.cursor } } : {},
        orderBy: { id: 'asc' },
        take: input.limit + 1,
      });
      return planCatalogSchema.parse({
        items: rows.slice(0, input.limit),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
      });
    }),
  history: adminProcedure
    .input(paginationSchema.strict())
    .output(billingHistorySchema)
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.billingEvent.findMany({
        where: input.cursor ? { id: { lt: input.cursor } } : {},
        orderBy: { id: 'desc' },
        take: input.limit + 1,
      });
      return {
        items: rows.slice(0, input.limit),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
      };
    }),
  startCheckout: adminProcedure
    .input(empty)
    .output(checkoutResultSchema)
    .mutation(({ ctx }) =>
      new SimulatedGatewayProvider(ctx.db, ctx.actor.tenantId).createSubscription(),
    ),
  checkout: adminProcedure
    .input(checkoutInputSchema)
    .output(checkoutSchema)
    .query(({ ctx, input }) =>
      new SimulatedGatewayProvider(ctx.db, ctx.actor.tenantId).checkout(input.id, input.token),
    ),
  checkoutAction: adminProcedure
    .input(checkoutInputSchema.extend({ action: z.enum(['success', 'decline', 'cancel']) }))
    .output(ok)
    .mutation(({ ctx, input }) =>
      new SimulatedGatewayProvider(ctx.db, ctx.actor.tenantId).simulate(
        input.id,
        input.token,
        input.action,
      ),
    ),
  cancel: adminProcedure
    .input(z.object({ id: idSchema }).strict())
    .output(ok)
    .mutation(({ ctx, input }) =>
      new SimulatedGatewayProvider(ctx.db, ctx.actor.tenantId).cancelSubscription(input.id),
    ),
  advance: adminProcedure
    .input(
      z
        .object({
          id: idSchema,
          scenario: z.enum(['renew', 'fail', 'expire']),
          requestId: idSchema,
        })
        .strict(),
    )
    .output(ok)
    .mutation(({ ctx, input }) =>
      new SimulatedGatewayProvider(ctx.db, ctx.actor.tenantId).advance(
        input.id,
        input.scenario,
        input.requestId,
      ),
    ),
});
