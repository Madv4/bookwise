import { z } from 'zod';
import { idSchema, planLimitsSchema } from './schemas.js';
export const subscriptionStatusSchema = z.enum([
  'TRIALING',
  'ACTIVE',
  'PAST_DUE',
  'CANCELLED',
  'EXPIRED',
]);
export const gatewayEventSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    subscriptionId: idSchema,
    type: z.enum([
      'subscription.activated',
      'subscription.charged',
      'payment.failed',
      'subscription.cancelled',
      'subscription.expired',
    ]),
    sequence: z.number().int().positive(),
    planKey: z.enum(['FREE', 'PRO']),
    status: subscriptionStatusSchema,
    cancelAtPeriodEnd: z.boolean(),
    currentPeriodStart: z.string().datetime(),
    currentPeriodEnd: z.string().datetime(),
  })
  .strict()
  .refine((v) => v.currentPeriodStart < v.currentPeriodEnd, 'Invalid billing period');
export type GatewayEvent = z.infer<typeof gatewayEventSchema>;
export const checkoutInputSchema = z
  .object({ id: idSchema, token: z.string().min(32).max(128) })
  .strict();
export const checkoutSchema = z.object({
  id: idSchema,
  status: subscriptionStatusSchema,
  amountMinor: z.number().int(),
  currency: z.string(),
  expiresAt: z.date(),
});
export const checkoutResultSchema = z.object({ id: idSchema, checkoutUrl: z.string().url() });
export const billingCurrentSchema = z.object({
  planKey: z.enum(['FREE', 'PRO']),
  limits: planLimitsSchema,
  status: subscriptionStatusSchema,
  currentPeriodEnd: z.date().nullable(),
  cancelAtPeriodEnd: z.boolean(),
  gatewaySubscriptionId: idSchema.nullable(),
  staffCount: z.number().int(),
  appointments: z.number().int(),
  apiRequests: z.number().int(),
  periodStart: z.date(),
  readOnlyStaffIds: z.array(idSchema),
  devTools: z.boolean(),
});
export const billingHistorySchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      type: z.string(),
      createdAt: z.date(),
      processedAt: z.date().nullable(),
    }),
  ),
  nextCursor: idSchema.nullable(),
});
export const planCatalogSchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      key: z.enum(['FREE', 'PRO']),
      name: z.string(),
      priceMinor: z.number().int(),
      limits: planLimitsSchema,
    }),
  ),
  nextCursor: idSchema.nullable(),
});
