import { z } from 'zod';
import { idSchema, paginationSchema } from './schemas.js';
export const invoiceStatusSchema = z.enum(['DRAFT', 'ISSUED', 'PAID', 'VOID']);
export const paymentMethodSchema = z.enum(['CASH', 'UPI', 'CARD', 'OTHER']);
export const invoiceSchema = z.object({
  id: idSchema,
  appointmentId: idSchema,
  number: z.string(),
  subtotalMinor: z.number().int().nonnegative(),
  taxMinor: z.number().int().nonnegative(),
  totalMinor: z.number().int().nonnegative(),
  currency: z.string(),
  status: invoiceStatusSchema,
  issuedAt: z.date(),
  paidAt: z.date().nullable(),
  paymentMethod: paymentMethodSchema.nullable(),
});
export const invoiceListSchema = paginationSchema
  .extend({ status: invoiceStatusSchema.optional() })
  .strict();
export const invoicePageSchema = z.object({
  items: z.array(invoiceSchema),
  nextCursor: idSchema.nullable(),
});
export const invoicePaymentSchema = z
  .object({ id: idSchema, method: paymentMethodSchema })
  .strict();
