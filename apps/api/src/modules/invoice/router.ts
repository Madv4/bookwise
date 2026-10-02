import { z } from 'zod';
import {
  idSchema,
  invoiceSchema,
  invoiceListSchema,
  invoicePageSchema,
  invoicePaymentSchema,
} from '@bookwise/shared';
import { router, tenantProcedure } from '../../trpc.js';
import { getInvoice, listInvoices, recordPayment } from './service.js';
export const invoiceRouter = router({
  list: tenantProcedure
    .input(invoiceListSchema)
    .output(invoicePageSchema)
    .query(({ ctx, input }) => listInvoices(ctx.db, ctx.actor, input)),
  get: tenantProcedure
    .input(z.object({ id: idSchema }).strict())
    .output(invoiceSchema)
    .query(({ ctx, input }) => getInvoice(ctx.db, ctx.actor, input.id)),
  recordPayment: tenantProcedure
    .input(invoicePaymentSchema)
    .output(invoiceSchema)
    .mutation(({ ctx, input }) => recordPayment(ctx.db, ctx.actor, input)),
});
