import { z } from 'zod';
import { DateTime } from 'luxon';
import { dateSchema, idSchema, statusSchema } from './schemas.js';
export const reportFilterSchema = z
  .object({
    from: dateSchema,
    to: dateSchema,
    serviceId: idSchema.optional(),
    staffProfileId: idSchema.optional(),
    status: statusSchema.optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .strict()
  .refine((value) => {
    const days = (Date.parse(value.to) - Date.parse(value.from)) / 86400000;
    return days >= 0 && days < 366;
  }, 'Choose a date range of 1 to 366 days');
export type ReportFilter = z.infer<typeof reportFilterSchema>;
const kpiSchema = z.object({
  revenueMinor: z.number(),
  appointments: z.number().int(),
  completionRate: z.number(),
  noShowRate: z.number(),
  newCustomers: z.number().int(),
  returningCustomers: z.number().int(),
  unidentifiedBookings: z.number().int(),
  averageBookingValueMinor: z.number(),
});
export const reportPeriodSchema = z.object({
  from: dateSchema,
  to: dateSchema,
  kpis: kpiSchema,
  revenueByDay: z.array(z.object({ date: dateSchema, revenueMinor: z.number() })),
  byStatus: z.array(z.object({ status: statusSchema, count: z.number().int() })),
  heatmap: z.array(
    z.object({ weekday: z.number().int(), hour: z.number().int(), count: z.number().int() }),
  ),
  topServices: z.array(z.object({ id: idSchema, name: z.string(), count: z.number().int() })),
  utilization: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      bookedMinutes: z.number(),
      availableMinutes: z.number(),
      percent: z.number().nullable(),
    }),
  ),
});
export const analyticsReportSchema = z.object({
  advancedEnabled: z.boolean().optional(),
  timezone: z.string(),
  currency: z.string(),
  generatedAt: z.string().datetime(),
  filters: reportFilterSchema,
  current: reportPeriodSchema,
  previous: reportPeriodSchema,
});
export type AnalyticsReport = z.infer<typeof analyticsReportSchema>;
export function reportPreset(
  preset: 'today' | '7d' | '30d' | 'month',
  timezone: string,
  now = new Date(),
) {
  const today = DateTime.fromJSDate(now).setZone(timezone).startOf('day');
  const start =
    preset === 'month'
      ? today.startOf('month')
      : today.minus({ days: preset === '7d' ? 6 : preset === '30d' ? 29 : 0 });
  return { from: start.toISODate()!, to: today.toISODate()! };
}
