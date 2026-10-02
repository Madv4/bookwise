import { z } from 'zod';
import { idSchema, statusSchema } from './schemas.js';
import { bookingInputSchema, staffChoiceSchema } from './booking.js';
export const apiScopes = [
  'appointments:read',
  'appointments:write',
  'services:read',
  'availability:read',
] as const;
export const apiScopeSchema = z.enum(apiScopes);
export const webhookEvents = [
  'appointment.created',
  'appointment.updated',
  'appointment.cancelled',
  'appointment.completed',
  'subscription.updated',
] as const;
export const webhookEventNameSchema = z.enum(webhookEvents);
export const apiKeyInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z
      .array(apiScopeSchema)
      .min(1)
      .max(4)
      .refine((v) => new Set(v).size === v.length, 'Choose unique scopes'),
  })
  .strict();
export const apiKeySchema = z.object({
  id: idSchema,
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(apiScopeSchema),
  lastUsedAt: z.date().nullable(),
  revokedAt: z.date().nullable(),
  createdAt: z.date(),
});
export const newApiKeySchema = z.object({ key: z.string(), record: apiKeySchema });
export const webhookInputSchema = z
  .object({
    url: z.string().url().max(2000),
    events: z
      .array(webhookEventNameSchema)
      .min(1)
      .max(5)
      .refine((v) => new Set(v).size === v.length, 'Choose unique events'),
  })
  .strict();
export const webhookEndpointSchema = z.object({
  id: idSchema,
  url: z.string().url(),
  events: z.array(webhookEventNameSchema),
  isActive: z.boolean(),
  createdAt: z.date(),
});
export const newWebhookSchema = z.object({ secret: z.string(), record: webhookEndpointSchema });
export const webhookDeliverySchema = z.object({
  id: idSchema,
  endpointId: idSchema,
  event: webhookEventNameSchema,
  status: z.string(),
  attempts: z.number().int(),
  lastResponseCode: z.number().int().nullable(),
  nextRetryAt: z.date().nullable(),
  createdAt: z.date(),
});
export const restPageInputSchema = z
  .object({
    cursor: idSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
export const restAppointmentListSchema = restPageInputSchema.extend({
  id: idSchema.optional(),
  serviceId: idSchema.optional(),
  staffProfileId: idSchema.optional(),
  status: statusSchema.optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});
export const restBookingSchema = bookingInputSchema.omit({ idempotencyKey: true }).extend({
  guestName: z.string().trim().min(1).max(120),
  guestEmail: z.string().email().max(254),
});
export const restPatchSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('reschedule'),
      startsAt: z.string().datetime({ offset: true }),
      staffProfileId: staffChoiceSchema,
    })
    .strict(),
  z.object({ action: z.literal('cancel'), reason: z.string().trim().min(1).max(500) }).strict(),
  z
    .object({ action: z.literal('status'), status: z.enum(['CONFIRMED', 'COMPLETED', 'NO_SHOW']) })
    .strict(),
]);
export const restAppointmentSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  id: idSchema,
  serviceId: idSchema,
  staffProfileId: idSchema,
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  status: statusSchema,
  guestName: z.string().nullable(),
  priceMinor: z.number().int(),
  durationMinutes: z.number().int(),
  notes: z.string().nullable(),
});
export const restServiceSchema = z.object({
  id: idSchema,
  name: z.string(),
  description: z.string().nullable(),
  durationMinutes: z.number().int(),
  bufferBeforeMinutes: z.number().int(),
  bufferAfterMinutes: z.number().int(),
  priceMinor: z.number().int(),
  currency: z.string(),
});
