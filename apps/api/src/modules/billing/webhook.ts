import express, { type Express } from 'express';
import { getTenantDb, Prisma } from '@bookwise/db';
import { UnauthorizedError, ConflictError, type GatewayEvent } from '@bookwise/shared';
import { billingWebhookProvider } from '../mock-gateway/provider.js';
import { retryTransaction, transactionOptions } from '../../transactions.js';
import { invalidateBookings } from '../booking/service.js';

export async function applyBillingEvent(event: GatewayEvent) {
  // This is the signed webhook trust boundary; the verified tenant still receives a scoped client.
  const db = getTenantDb(event.tenantId);
  const run = () =>
    db.$transaction(
      async (tx) => {
        const prior = await tx.billingEvent.findUnique({ where: { providerEventId: event.id } });
        if (prior) return { duplicate: true, applied: false };
        await tx.billingEvent.create({
          data: {
            tenantId: event.tenantId,
            providerEventId: event.id,
            type: event.type,
            payload: event,
            processedAt: new Date(),
          },
        });
        const changed = await tx.subscription.updateMany({
          where: {
            tenantId: event.tenantId,
            gatewaySubscriptionId: event.subscriptionId,
            lastGatewaySequence: { lt: event.sequence },
          },
          data: {
            planKey: event.planKey,
            status: event.status,
            currentPeriodStart: new Date(event.currentPeriodStart),
            currentPeriodEnd: new Date(event.currentPeriodEnd),
            cancelAtPeriodEnd: event.cancelAtPeriodEnd,
            lastGatewaySequence: event.sequence,
          },
        });
        if (changed.count) {
          await tx.auditLog.create({
            data: {
              tenantId: event.tenantId,
              action: 'subscription.updated',
              entityType: 'Subscription',
              entityId: event.subscriptionId,
              metadata: { providerEventId: event.id, sequence: event.sequence },
            },
          });
          await tx.outbox.create({
            data: {
              tenantId: event.tenantId,
              queue: 'maintenance',
              jobId: `billing-cache-${event.id}`,
              payload: { kind: 'invalidate' },
            },
          });
          await tx.outbox.create({
            data: {
              tenantId: event.tenantId,
              queue: 'webhooks',
              jobId: `billing-hook-${event.id}`,
              payload: { event: 'subscription.updated' },
            },
          });
        }
        return { duplicate: false, applied: changed.count === 1 };
      },
      { ...transactionOptions, isolationLevel: 'Serializable' },
    );
  let result;
  try {
    result = await retryTransaction(
      run,
      () => new ConflictError('BILLING_BUSY', 'Retry this billing event'),
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      (await db.billingEvent.findUnique({ where: { providerEventId: event.id } }))
    )
      return { duplicate: true, applied: false };
    throw error;
  }
  if (result.applied) await invalidateBookings(event.tenantId);
  return result;
}
export function registerBillingWebhook(app: Express) {
  app.post(
    '/webhooks/billing',
    express.raw({ type: 'application/json', limit: '64kb' }),
    async (req, res) => {
      if (
        !Buffer.isBuffer(req.body) ||
        !billingWebhookProvider.verifyWebhookSignature(
          req.body,
          req.get('X-BookWise-Timestamp'),
          req.get('X-BookWise-Signature'),
        )
      )
        throw new UnauthorizedError();
      const event = await billingWebhookProvider.parseWebhookEvent(req.body);
      res.json({ ok: true, ...(await applyBillingEvent(event)) });
    },
  );
}
