import { createHash, createHmac, randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { getTenantDb, verifyGateway, type TenantDb, type Prisma, planAccess } from '@bookwise/db';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
  NotFoundError,
  gatewayEventSchema,
  type GatewayEvent,
} from '@bookwise/shared';
import { env } from '../../config.js';
import { retryTransaction, transactionOptions } from '../../transactions.js';
type Tx = Omit<TenantDb, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;
type Gateway = Prisma.GatewaySubscriptionGetPayload<Record<string, never>>;
export interface BillingProvider {
  createSubscription(): Promise<{ id: string; checkoutUrl: string }>;
  cancelSubscription(id: string): Promise<{ ok: true }>;
  verifyWebhookSignature(body: Buffer, timestamp?: string, signature?: string): boolean;
  parseWebhookEvent(body: Buffer): Promise<GatewayEvent>;
}
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const tokenFor = (id: string) =>
  createHmac('sha256', env.GATEWAY_SECRET).update(`checkout:${id}`).digest('base64url');
export class SimulatedGatewayProvider implements BillingProvider {
  constructor(
    private db: TenantDb,
    private tenantId: string,
  ) {}
  private transaction<T>(fn: (tx: Tx) => Promise<T>) {
    return retryTransaction(
      () => this.db.$transaction(fn, { ...transactionOptions, isolationLevel: 'Serializable' }),
      () => new ConflictError('BILLING_BUSY', 'Billing is busy; please retry'),
    );
  }
  verifyWebhookSignature(body: Buffer, timestamp?: string, signature?: string) {
    return billingWebhookProvider.verifyWebhookSignature(body, timestamp, signature);
  }
  parseWebhookEvent(body: Buffer) {
    return billingWebhookProvider.parseWebhookEvent(body);
  }
  async createSubscription() {
    const id = await this.transaction(async (tx) => {
      const access = await planAccess(tx, this.tenantId);
      if (access.key === 'PRO')
        throw new ConflictError('ALREADY_PRO', 'Your PRO subscription is already active');
      const pending = access.subscription?.gatewaySubscriptionId
        ? await tx.gatewaySubscription.findUnique({
            where: { id: access.subscription.gatewaySubscriptionId },
          })
        : null;
      if (pending?.status === 'TRIALING' && +pending.createdAt > Date.now() - 1800000)
        return pending.id;
      // Do not replace a paid checkout while its webhook is still in flight.
      if (
        pending &&
        ['ACTIVE', 'PAST_DUE'].includes(pending.status) &&
        +pending.currentPeriodEnd +
          (pending.status === 'PAST_DUE' && !pending.cancelAtPeriodEnd
            ? env.SUBSCRIPTION_GRACE_HOURS * 3600000
            : 0) >
          Date.now()
      )
        return pending.id;
      const plan = await tx.plan.findUniqueOrThrow({ where: { key: 'PRO' } });
      const id = randomUUID();
      const start = new Date();
      const end = DateTime.fromJSDate(start).plus({ months: 1 }).toJSDate();
      await tx.gatewaySubscription.create({
        data: {
          id,
          tenantId: this.tenantId,
          planKey: 'PRO',
          checkoutTokenHash: hash(tokenFor(id)),
          currentPeriodStart: start,
          currentPeriodEnd: end,
        },
      });
      // Snapshot the quote without storing any card details.
      await tx.gatewayPayment.create({
        data: {
          tenantId: this.tenantId,
          subscriptionId: id,
          amountMinor: plan.priceMinor,
          currency: 'INR',
          status: 'PENDING',
        },
      });
      await tx.subscription.upsert({
        where: { tenantId: this.tenantId },
        create: {
          tenantId: this.tenantId,
          planKey: 'FREE',
          currentPeriodStart: start,
          currentPeriodEnd: end,
          gatewaySubscriptionId: id,
        },
        update: { gatewaySubscriptionId: id, lastGatewaySequence: 0 },
      });
      return id;
    });
    return { id, checkoutUrl: `${env.WEB_URL}/mock-checkout/${id}?token=${tokenFor(id)}` };
  }
  private async checkoutRow(tx: Tx, id: string, token: string) {
    const row = await tx.gatewaySubscription.findUnique({ where: { id } });
    const sub = await tx.subscription.findUnique({ where: { tenantId: this.tenantId } });
    if (!row || row.checkoutTokenHash !== hash(token) || sub?.gatewaySubscriptionId !== id)
      throw new NotFoundError();
    return row;
  }
  async checkout(id: string, token: string) {
    const row = await this.checkoutRow(this.db, id, token);
    const quote = await this.db.gatewayPayment.findFirstOrThrow({
      where: { subscriptionId: id },
      orderBy: { createdAt: 'asc' },
    });
    return {
      id,
      status: row.status,
      amountMinor: quote.amountMinor,
      currency: quote.currency,
      expiresAt: new Date(+row.createdAt + 1800000),
    };
  }
  private async events(
    tx: Tx,
    row: Gateway,
    types: GatewayEvent['type'][],
    planKey: 'FREE' | 'PRO',
    requestId?: string,
  ) {
    const ids: string[] = [];
    for (const [index, type] of types.entries()) {
      const id = index === 0 && requestId ? requestId : randomUUID();
      const event = gatewayEventSchema.parse({
        id,
        tenantId: this.tenantId,
        subscriptionId: row.id,
        type,
        sequence: row.sequence + index + 1,
        planKey,
        status: row.status,
        cancelAtPeriodEnd: row.cancelAtPeriodEnd,
        currentPeriodStart: row.currentPeriodStart.toISOString(),
        currentPeriodEnd: row.currentPeriodEnd.toISOString(),
      });
      await tx.gatewayEvent.create({
        data: {
          id,
          tenantId: this.tenantId,
          subscriptionId: row.id,
          type,
          sequence: event.sequence,
          payload: event,
        },
      });
      ids.push(id);
    }
    await tx.gatewaySubscription.update({
      where: { id: row.id },
      data: { sequence: row.sequence + types.length },
    });
    await tx.outbox.create({
      data: {
        tenantId: this.tenantId,
        queue: 'gateway',
        jobId: `gateway-${ids[0]}`,
        payload: { eventIds: ids },
      },
    });
  }
  async simulate(id: string, token: string, action: 'success' | 'decline' | 'cancel') {
    await this.transaction(async (tx) => {
      let row = await this.checkoutRow(tx, id, token);
      if (row.status !== 'TRIALING') return; // A checkout choice is single-use.
      if (+row.createdAt + 1800000 <= Date.now())
        throw new ConflictError('CHECKOUT_EXPIRED', 'Start a new checkout');
      const status =
        action === 'success' ? 'ACTIVE' : action === 'decline' ? 'EXPIRED' : 'CANCELLED';
      const start = new Date();
      row = await tx.gatewaySubscription.update({
        where: { id },
        data: {
          status,
          currentPeriodStart: start,
          currentPeriodEnd: DateTime.fromJSDate(start).plus({ months: 1 }).toJSDate(),
        },
      });
      await tx.gatewayPayment.updateMany({
        where: { subscriptionId: id, status: 'PENDING' },
        data: {
          status:
            action === 'success' ? 'SUCCEEDED' : action === 'decline' ? 'DECLINED' : 'CANCELLED',
        },
      });
      await this.events(
        tx,
        row,
        action === 'success'
          ? ['subscription.activated', 'subscription.charged']
          : [action === 'decline' ? 'payment.failed' : 'subscription.cancelled'],
        action === 'success' ? 'PRO' : 'FREE',
      );
    });
    return { ok: true as const };
  }
  async cancelSubscription(id: string) {
    await this.transaction(async (tx) => {
      const row = await this.currentGateway(tx, id);
      if (row.cancelAtPeriodEnd) return;
      if (!['ACTIVE', 'PAST_DUE'].includes(row.status))
        throw new ConflictError('SUBSCRIPTION_STATE', 'No active subscription to cancel');
      const updated = await tx.gatewaySubscription.update({
        where: { id },
        data: { cancelAtPeriodEnd: true },
      });
      await this.events(tx, updated, ['subscription.cancelled'], 'PRO');
    });
    return { ok: true as const };
  }
  private async currentGateway(tx: Tx, id: string) {
    const row = await tx.gatewaySubscription.findUnique({ where: { id } });
    const subscription = await tx.subscription.findUnique({ where: { tenantId: this.tenantId } });
    if (!row || subscription?.gatewaySubscriptionId !== id) throw new NotFoundError();
    return row;
  }
  async advance(id: string, scenario: 'renew' | 'fail' | 'expire', requestId: string) {
    if (env.NODE_ENV === 'production') throw new ForbiddenError();
    await this.transaction(async (tx) => {
      const row = await this.currentGateway(tx, id);
      const prior = await tx.gatewayEvent.findUnique({ where: { id: requestId } });
      if (prior) {
        if (prior.subscriptionId !== id) throw new NotFoundError();
        return;
      }
      if (!['ACTIVE', 'PAST_DUE'].includes(row.status))
        throw new ConflictError('SUBSCRIPTION_STATE', 'Complete checkout before advancing time');
      if (scenario === 'renew' && row.cancelAtPeriodEnd)
        throw new ConflictError('CANCELLATION_SCHEDULED', 'This subscription is scheduled to end');
      const start =
        scenario === 'renew'
          ? new Date(Math.max(Date.now(), +row.currentPeriodEnd))
          : DateTime.now().minus({ months: 1 }).toJSDate();
      const end =
        scenario === 'renew'
          ? DateTime.fromJSDate(start).plus({ months: 1 }).toJSDate()
          : new Date();
      const updated = await tx.gatewaySubscription.update({
        where: { id },
        data: {
          status: scenario === 'renew' ? 'ACTIVE' : scenario === 'fail' ? 'PAST_DUE' : 'EXPIRED',
          currentPeriodStart: start,
          currentPeriodEnd: end,
        },
      });
      if (scenario !== 'expire') {
        const plan = await tx.plan.findUniqueOrThrow({ where: { key: 'PRO' } });
        await tx.gatewayPayment.create({
          data: {
            tenantId: this.tenantId,
            subscriptionId: id,
            amountMinor: plan.priceMinor,
            currency: 'INR',
            status: scenario === 'renew' ? 'SUCCEEDED' : 'DECLINED',
          },
        });
      }
      await this.events(
        tx,
        updated,
        [
          scenario === 'renew'
            ? 'subscription.charged'
            : scenario === 'fail'
              ? 'payment.failed'
              : 'subscription.expired',
        ],
        scenario === 'expire' ? 'FREE' : 'PRO',
        requestId,
      );
    });
    return { ok: true as const };
  }
}

// Provider-specific authenticity checks stay outside BookWise's state-transition handler.
export const billingWebhookProvider: Pick<
  BillingProvider,
  'verifyWebhookSignature' | 'parseWebhookEvent'
> = {
  verifyWebhookSignature(body, timestamp, signature) {
    return verifyGateway(body, timestamp, signature, env.GATEWAY_SECRET);
  },
  async parseWebhookEvent(body) {
    let event: GatewayEvent;
    try {
      event = gatewayEventSchema.parse(JSON.parse(body.toString('utf8')));
    } catch {
      throw new ValidationError('Invalid billing event');
    }
    const source = await getTenantDb(event.tenantId).gatewayEvent.findUnique({
      where: { id: event.id },
    });
    if (
      !source ||
      source.subscriptionId !== event.subscriptionId ||
      JSON.stringify(gatewayEventSchema.parse(source.payload)) !== JSON.stringify(event)
    )
      throw new NotFoundError();
    return event;
  },
};
