import { z } from 'zod';
import { idSchema, dateSchema, statusSchema } from './schemas.js';
export const staffChoiceSchema = z.union([idSchema, z.literal('ANY')]);
export const availabilityInputSchema = z
  .object({
    serviceId: idSchema,
    staffProfileId: staffChoiceSchema,
    from: dateSchema,
    to: dateSchema,
  })
  .strict()
  .refine((value) => {
    const days = (Date.parse(value.to) - Date.parse(value.from)) / 86400000;
    return days >= 0 && days <= 30;
  }, 'Choose a date range of at most 31 days');
export const slotSchema = z.object({
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  staffProfileId: idSchema,
  localDate: dateSchema,
  priceMinor: z.number().int(),
  durationMinutes: z.number().int(),
});
export const bookingInputSchema = z
  .object({
    serviceId: idSchema,
    staffProfileId: staffChoiceSchema,
    startsAt: z.string().datetime({ offset: true }),
    idempotencyKey: z.string().uuid(),
    guestName: z.string().trim().min(1).max(120).optional(),
    guestEmail: z.string().email().max(254).optional(),
    guestPhone: z.string().max(30).optional(),
    notes: z.string().max(2000).optional(),
  })
  .strict();
export const appointmentSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  customerMembershipId: idSchema.nullable(),
  guestName: z.string().nullable(),
  staffProfileId: idSchema,
  serviceId: idSchema,
  startsAt: z.date(),
  endsAt: z.date(),
  status: statusSchema,
  priceMinor: z.number().int(),
  durationMinutes: z.number().int(),
  notes: z.string().nullable(),
});
export const bookingResultSchema = z.object({
  appointment: appointmentSchema,
  manageToken: z.string(),
});
export const cancelInputSchema = z
  .object({ id: idSchema, reason: z.string().trim().min(1).max(500) })
  .strict();
export const rescheduleInputSchema = z
  .object({
    id: idSchema,
    startsAt: z.string().datetime({ offset: true }),
    staffProfileId: staffChoiceSchema,
  })
  .strict();
