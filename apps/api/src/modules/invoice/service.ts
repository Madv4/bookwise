import { retryTransaction, transactionOptions } from '../../transactions.js';
import { invalidateAnalytics } from '../analytics/cache.js';
import type { TenantDb, Prisma } from '@bookwise/db';
import {
  can,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  type Actor,
  type invoiceListSchema,
  type invoicePaymentSchema,
} from '@bookwise/shared';
import type { z } from 'zod';

export function invoiceVisibility(actor: Actor): Prisma.InvoiceWhereInput {
  if (!actor.isActive) throw new ForbiddenError();
  if (actor.role === 'ADMIN') return {};
  if (actor.role === 'CUSTOMER') return { appointment: { customerMembershipId: actor.id } };
  if (!actor.staffProfileId) throw new ForbiddenError();
  // Staff receive only invoices for their appointments to record manual payments.
  return { appointment: { staffProfileId: actor.staffProfileId } };
}
export async function listInvoices(
  db: TenantDb,
  actor: Actor,
  input: z.infer<typeof invoiceListSchema>,
) {
  const rows = await db.invoice.findMany({
    where: {
      ...invoiceVisibility(actor),
      ...(input.status ? { status: input.status } : {}),
      ...(input.cursor ? { id: { lt: input.cursor } } : {}),
    },
    orderBy: { id: 'desc' },
    take: input.limit + 1,
  });
  const items = rows.slice(0, input.limit);
  return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
}
export async function getInvoice(db: TenantDb, actor: Actor, id: string) {
  const invoice = await db.invoice.findFirst({
    where: { id, ...invoiceVisibility(actor) },
    include: {
      appointment: {
        include: {
          service: { select: { name: true } },
          customer: { select: { user: { select: { name: true } } } },
        },
      },
    },
  });
  if (!invoice) throw new NotFoundError();
  if (!can(actor, 'invoice:read', invoice.appointment)) throw new ForbiddenError();
  return invoice;
}
export async function recordPayment(
  db: TenantDb,
  actor: Actor,
  input: z.infer<typeof invoicePaymentSchema>,
) {
  const result = await retryTransaction(
    () =>
      db.$transaction(async (tx) => {
        const invoice = await tx.invoice.findFirst({
          where: { id: input.id, ...invoiceVisibility(actor) },
          include: { appointment: true },
        });
        if (!invoice) throw new NotFoundError();
        if (!can(actor, 'invoice:pay', invoice.appointment)) throw new ForbiddenError();
        if (invoice.status === 'PAID' && invoice.paymentMethod === input.method) return invoice;
        if (invoice.status !== 'ISSUED')
          throw new ConflictError('INVOICE_STATE', 'Only an issued invoice can be marked paid');
        const changed = await tx.invoice.updateMany({
          where: { id: input.id, status: 'ISSUED' },
          data: { status: 'PAID', paidAt: new Date(), paymentMethod: input.method },
        });
        if (!changed.count) {
          const current = await tx.invoice.findUnique({ where: { id: input.id } });
          if (current?.status === 'PAID' && current.paymentMethod === input.method) return current;
          throw new ConflictError(
            'INVOICE_STATE',
            'This invoice was changed; refresh and try again',
          );
        }
        await tx.auditLog.create({
          data: {
            tenantId: actor.tenantId,
            actorMembershipId: actor.id,
            action: 'invoice.payment-recorded',
            entityType: 'Invoice',
            entityId: input.id,
            metadata: {
              method: input.method,
              totalMinor: invoice.totalMinor,
              currency: invoice.currency,
            },
          },
        });
        return tx.invoice.findUniqueOrThrow({ where: { id: input.id } });
      }, transactionOptions),
    () =>
      new ConflictError(
        'INVOICE_STATE',
        'Payment could not be recorded due to concurrent changes. Please retry.',
      ),
  );
  await invalidateAnalytics(actor.tenantId);
  return result;
}
