import { z } from 'zod';
import { IANAZone } from 'luxon';
export const idSchema = z.string().uuid();
export const roleSchema = z.enum(['ADMIN', 'STAFF', 'CUSTOMER']);
export const statusSchema = z.enum(['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']);
export const timezoneSchema = z
  .string()
  .refine((value) => IANAZone.isValidZone(value), 'Use a valid IANA timezone');
const reserved = new Set([
  'admin',
  'api',
  'app',
  'login',
  'b',
  'signup',
  'auth',
  'v1',
  'mock-checkout',
  'health',
  'ready',
]);
export const slugSchema = z
  .string()
  .min(3)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .refine((value) => !reserved.has(value), 'This address is reserved');
export const wallTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const dateSchema = z.string().date();
export const paginationSchema = z.object({
  cursor: idSchema.optional(),
  limit: z.number().int().min(1).max(100).default(25),
});
export const serviceInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).optional(),
    durationMinutes: z.number().int().min(5).max(480),
    bufferBeforeMinutes: z.number().int().min(0).max(120).default(0),
    bufferAfterMinutes: z.number().int().min(0).max(120).default(0),
    priceMinor: z.number().int().min(0).max(100000000),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .default('INR'),
    isActive: z.boolean().default(true),
  })
  .strict();
export const hoursInputSchema = z
  .object({
    staffProfileId: idSchema,
    weekday: z.number().int().min(0).max(6),
    startTime: wallTimeSchema,
    endTime: wallTimeSchema,
  })
  .refine((value) => value.startTime < value.endTime, 'End must be after start');
export const signupSchema = z
  .object({
    email: z.string().email().max(254),
    password: z.string().min(10).max(128),
    name: z.string().trim().min(1).max(120),
    businessName: z.string().trim().min(1).max(120),
    slug: slugSchema,
    timezone: timezoneSchema.default('Asia/Kolkata'),
    businessType: z.enum(['CLINIC', 'SALON', 'TUTOR', 'PHYSIOTHERAPY', 'OTHER']).default('OTHER'),
  })
  .strict();
export const credentialsSchema = z
  .object({ email: z.string().email().max(254), password: z.string().min(1).max(128) })
  .strict();
export const planLimitsSchema = z
  .object({
    staff: z.number().int().positive().nullable(),
    appointments: z.number().int().positive(),
    api: z.boolean(),
    apiRequestsPerMinute: z.number().int().nonnegative().default(600),
    webhooks: z.boolean(),
    advancedAnalytics: z.boolean(),
    exports: z.boolean(),
    customBranding: z.boolean(),
  })
  .strict();
export const FREE_LIMITS = planLimitsSchema.parse({
  staff: 1,
  appointments: 50,
  api: false,
  apiRequestsPerMinute: 0,
  webhooks: false,
  advancedAnalytics: false,
  exports: false,
  customBranding: false,
});
export const PRO_LIMITS = planLimitsSchema.parse({
  staff: null,
  appointments: 1000,
  api: true,
  webhooks: true,
  advancedAnalytics: true,
  exports: true,
  customBranding: true,
});
