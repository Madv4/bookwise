import type { Job } from 'bullmq';
import { rawDb, planAccess, webhookUrl, stableWebhookId, signGateway } from '@bookwise/db';
import { readEnv, idSchema, webhookEventNameSchema } from '@bookwise/shared';
import { z } from 'zod';
const jobSchema = z.object({
  tenantId: idSchema,
  event: webhookEventNameSchema,
  appointmentId: idSchema.optional(),
  deliveryId: idSchema.optional(),
});
export async function processWebhookJob(job: Pick<Job, 'data' | 'id' | 'attemptsMade' | 'opts'>) {
  const input = jobSchema.parse(job.data);
  const env = readEnv();
  // A trusted worker may enumerate across tenants; each lookup and write names the job tenant.
  const allowed = (await planAccess(rawDb, input.tenantId)).limits.webhooks;
  if (!input.deliveryId) {
    if (!allowed) return;
    const endpoints = await rawDb.webhookEndpoint.findMany({
      where: { tenantId: input.tenantId, isActive: true, events: { has: input.event } },
    });
    const appointment = input.appointmentId
      ? await rawDb.appointment.findFirst({
          where: { id: input.appointmentId, tenantId: input.tenantId },
          select: {
            id: true,
            startsAt: true,
            endsAt: true,
            status: true,
            serviceId: true,
            staffProfileId: true,
          },
        })
      : null;
    if (input.appointmentId && !appointment) return;
    const subscription =
      input.event === 'subscription.updated'
        ? await rawDb.subscription.findUnique({
            where: { tenantId: input.tenantId },
            select: {
              planKey: true,
              status: true,
              currentPeriodEnd: true,
              cancelAtPeriodEnd: true,
            },
          })
        : null;
    if (!job.id) throw new Error('A durable job ID is required');
    const eventId = stableWebhookId(`event:${input.tenantId}:${job.id}`);
    for (const endpoint of endpoints) {
      const id = stableWebhookId(`delivery:${eventId}:${endpoint.id}`);
      const payload = JSON.parse(
        JSON.stringify({
          id: eventId,
          event: input.event,
          occurredAt: new Date().toISOString(),
          data: appointment ?? subscription,
        }),
      ) as { id: string; event: string };
      await rawDb.$transaction(async (tx) => {
        await tx.webhookDelivery.upsert({
          where: { id },
          create: {
            id,
            tenantId: input.tenantId,
            endpointId: endpoint.id,
            event: input.event,
            payload,
          },
          update: {},
        });
        await tx.outbox.upsert({
          where: { jobId: `delivery-${id}` },
          create: {
            tenantId: input.tenantId,
            queue: 'webhooks',
            jobId: `delivery-${id}`,
            payload: { deliveryId: id, event: input.event },
          },
          update: {},
        });
      });
    }
    return;
  }
  const delivery = await rawDb.webhookDelivery.findFirst({
    where: { id: input.deliveryId, tenantId: input.tenantId },
    include: { endpoint: true },
  });
  if (!delivery || delivery.status === 'SENT') return;
  if (!allowed || !delivery.endpoint.isActive) {
    await rawDb.webhookDelivery.updateMany({
      where: { id: delivery.id, tenantId: input.tenantId },
      data: { status: 'SKIPPED', nextRetryAt: null },
    });
    return;
  }
  const where = { id: delivery.id, tenantId: input.tenantId };
  await rawDb.webhookDelivery.updateMany({
    where,
    data: { status: 'DELIVERING', attempts: { increment: 1 }, nextRetryAt: null },
  });
  let responseCode: number | null = null;
  try {
    const url = webhookUrl(delivery.endpoint.url, env.WEBHOOK_ALLOWED_ORIGINS);
    const body = JSON.stringify(delivery.payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BookWise-Timestamp': timestamp,
        'X-BookWise-Signature': `sha256=${signGateway(body, timestamp, delivery.endpoint.secret)}`,
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    responseCode = response.status;
    await response.body?.cancel();
    if (!response.ok) throw new Error(`Webhook HTTP ${response.status}`);
    await rawDb.webhookDelivery.updateMany({
      where,
      data: { status: 'SENT', lastResponseCode: responseCode, nextRetryAt: null },
    });
  } catch (error) {
    const remaining = job.attemptsMade + 1 < (job.opts.attempts ?? 8);
    await rawDb.webhookDelivery.updateMany({
      where,
      data: {
        status: 'FAILED',
        lastResponseCode: responseCode,
        nextRetryAt: remaining ? new Date(Date.now() + 1000 * 2 ** job.attemptsMade) : null,
      },
    });
    throw error;
  }
}
