import { z } from 'zod';
import { idSchema, serviceInputSchema, timezoneSchema, wallTimeSchema } from './schemas.js';
export const serviceSchema = serviceInputSchema.strip().extend({
  id: idSchema,
  tenantId: idSchema,
  description: z.string().nullable(),
  deletedAt: z.date().nullable(),
});
export const staffSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  membershipId: idSchema,
  displayName: z.string(),
  bio: z.string().nullable(),
  color: z.string(),
  isBookable: z.boolean(),
  canEditOwnHours: z.boolean(),
});
export const staffUpdateSchema = z
  .object({
    id: idSchema,
    displayName: z.string().trim().min(1).max(120),
    bio: z.string().max(2000).nullable(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    isBookable: z.boolean(),
    canEditOwnHours: z.boolean(),
  })
  .strict();
export const shiftSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    startTime: wallTimeSchema,
    endTime: wallTimeSchema,
  })
  .strict()
  .refine((value) => value.startTime < value.endTime, 'End must be after start');
export const scheduleInputSchema = z
  .object({
    staffProfileId: idSchema,
    hours: z.array(shiftSchema).max(42),
    breaks: z.array(shiftSchema).max(42),
  })
  .strict()
  .superRefine((data, context) => {
    for (const key of ['hours', 'breaks'] as const) {
      for (let weekday = 0; weekday < 7; weekday++) {
        const rows = data[key]
          .filter((row) => row.weekday === weekday)
          .sort((a, b) => a.startTime.localeCompare(b.startTime));
        for (let index = 1; index < rows.length; index++)
          if (rows[index]!.startTime < rows[index - 1]!.endTime)
            context.addIssue({
              code: 'custom',
              path: [key],
              message: 'Shifts on the same day must not overlap',
            });
      }
    }
    for (const rest of data.breaks)
      if (
        !data.hours.some(
          (shift) =>
            shift.weekday === rest.weekday &&
            shift.startTime <= rest.startTime &&
            shift.endTime >= rest.endTime,
        )
      )
        context.addIssue({
          code: 'custom',
          path: ['breaks'],
          message: 'Each break must fit within a working shift',
        });
  });
export const scheduleSchema = z.object({
  hours: z.array(shiftSchema),
  breaks: z.array(shiftSchema),
});
export const timeOffInputSchema = z
  .object({
    staffProfileId: idSchema.nullable(),
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
    reason: z.string().max(500).optional(),
  })
  .strict()
  .refine(
    (value) => Date.parse(value.startsAt) < Date.parse(value.endsAt),
    'End must be after start',
  );
export const timeOffSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  staffProfileId: idSchema.nullable(),
  startsAt: z.date(),
  endsAt: z.date(),
  reason: z.string().nullable(),
});
export const settingsInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    timezone: timezoneSchema,
    currency: z.string().regex(/^[A-Z]{3}$/),
    address: z.string().max(500).nullable(),
    phone: z.string().max(30).nullable(),
    bookingLeadTimeMinutes: z.number().int().min(0).max(10080),
    maxAdvanceBookingDays: z.number().int().min(1).max(365),
    cancellationWindowHours: z.number().int().min(0).max(720),
    slotIntervalMinutes: z.number().int().min(5).max(120),
    autoConfirm: z.boolean(),
    autoInvoiceOnComplete: z.boolean(),
  })
  .strict();
export const settingsSchema = settingsInputSchema
  .strip()
  .extend({ id: idSchema, slug: z.string() });
export function pageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({ items: z.array(item), nextCursor: idSchema.nullable() });
}
export const assignmentSchema = z
  .object({
    staffProfileId: idSchema,
    serviceId: idSchema,
    priceOverrideMinor: z.number().int().min(0).max(100000000).nullable(),
    durationOverrideMinutes: z.number().int().min(5).max(480).nullable(),
  })
  .strict();
