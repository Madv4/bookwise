import { rawDb, signGateway } from '@bookwise/db';
import { gatewayEventSchema, idSchema } from '@bookwise/shared';
import { z } from 'zod';
export async function deliverGatewayEvents(
  data: unknown,
  options: { apiUrl: string; secret: string; duplicate: boolean; reverse: boolean },
) {
  const job = z
    .object({ tenantId: idSchema, eventIds: z.array(idSchema).min(1).max(10) })
    .parse(data);
  const ids = options.reverse ? [...job.eventIds].reverse() : job.eventIds;
  // Workers enumerate durable gateway events across tenants, always matching the job tenant.
  for (const id of ids) {
    const row = await rawDb.gatewayEvent.findFirstOrThrow({
      where: { id, tenantId: job.tenantId },
    });
    const body = JSON.stringify(gatewayEventSchema.parse(row.payload));
    for (let delivery = 0; delivery < (options.duplicate ? 2 : 1); delivery++) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const response = await fetch(`${options.apiUrl}/webhooks/billing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BookWise-Timestamp': timestamp,
          'X-BookWise-Signature': signGateway(body, timestamp, options.secret),
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error(`Billing webhook HTTP ${response.status}`);
    }
    await rawDb.gatewayEvent.updateMany({
      where: { id, tenantId: job.tenantId },
      data: { deliveredAt: new Date() },
    });
  }
}
export async function expireSubscriptions(graceHours: number, tenantId?: string) {
  const now = new Date();
  // Cross-tenant maintenance uses raw access, with guarded updates to avoid racing renewals.
  const rows = await rawDb.subscription.findMany({
    where: { ...(tenantId ? { tenantId } : {}), planKey: 'PRO', currentPeriodEnd: { lte: now } },
  });
  for (const row of rows) {
    if (
      row.status === 'PAST_DUE' &&
      !row.cancelAtPeriodEnd &&
      +row.currentPeriodEnd + graceHours * 3600000 > +now
    )
      continue;
    await rawDb.$transaction(async (tx) => {
      const changed = await tx.subscription.updateMany({
        where: { id: row.id, tenantId: row.tenantId, updatedAt: row.updatedAt },
        data: { planKey: 'FREE', status: 'EXPIRED' },
      });
      if (!changed.count) return;
      await tx.billingEvent.create({
        data: {
          tenantId: row.tenantId,
          providerEventId:
            'expiry-' + row.id + '-' + +row.currentPeriodEnd + '-' + row.lastGatewaySequence,
          type: 'subscription.expired',
          payload: {
            source: 'period-maintenance',
            currentPeriodEnd: row.currentPeriodEnd.toISOString(),
          },
          processedAt: now,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: row.tenantId,
          action: 'subscription.expired',
          entityType: 'Subscription',
          entityId: row.id,
          metadata: {},
        },
      });
      await tx.outbox.create({
        data: {
          tenantId: row.tenantId,
          queue: 'maintenance',
          jobId: `expiry-${row.id}-${+row.currentPeriodEnd}-${row.lastGatewaySequence}`,
          payload: { kind: 'invalidate' },
        },
      });
    });
  }
}
