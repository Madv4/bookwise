import type { Subscription, Plan } from '@prisma/client';
import { NotFoundError, PlanLimitError, planLimitsSchema } from '@bookwise/shared';

// Auth transactions also use this subset; each query explicitly names its tenant.
type PlanDb = {
  subscription: {
    findUnique(args: { where: { tenantId: string } }): PromiseLike<Subscription | null>;
  };
  plan: { findUnique(args: { where: { key: 'FREE' | 'PRO' } }): PromiseLike<Plan | null> };
  staffProfile: {
    findFirst(args: {
      where: { tenantId: string; id: string; deletedAt: null };
    }): PromiseLike<{ id: string } | null>;
    findMany(args: {
      where: { tenantId: string; deletedAt: null };
      orderBy: ({ createdAt: 'asc' } | { id: 'asc' })[];
      take: number;
      select: { id: true };
    }): PromiseLike<{ id: string }[]>;
  };
};
export async function planAccess(db: PlanDb, tenantId: string, now = new Date()) {
  const subscription = await db.subscription.findUnique({ where: { tenantId } });
  const grace = Number(process.env.SUBSCRIPTION_GRACE_HOURS ?? 72) * 3600000;
  const active =
    subscription &&
    subscription.planKey === 'PRO' &&
    ((subscription.status === 'ACTIVE' && +subscription.currentPeriodEnd > +now) ||
      (subscription.status === 'PAST_DUE' &&
        !subscription.cancelAtPeriodEnd &&
        +subscription.currentPeriodEnd + grace > +now));
  const key: 'FREE' | 'PRO' = active ? 'PRO' : 'FREE';
  const plan = await db.plan.findUnique({ where: { key } });
  if (!plan) throw new NotFoundError();
  return { key, limits: planLimitsSchema.parse(plan.limits), plan, subscription };
}
export async function requireFeature(
  db: PlanDb,
  tenantId: string,
  feature: 'api' | 'exports' | 'webhooks' | 'advancedAnalytics' | 'customBranding',
) {
  const access = await planAccess(db, tenantId);
  if (!access.limits[feature]) throw new PlanLimitError(`Your plan does not include ${feature}`);
  return access;
}
export async function assertWithinLimit(
  db: PlanDb,
  tenantId: string,
  resource: 'staff' | 'appointments',
  nextCount: number,
) {
  const { limits } = await planAccess(db, tenantId);
  const limit = limits[resource];
  if (limit !== null && nextCount > limit)
    throw new PlanLimitError(`Your plan allows ${limit} ${resource}`);
}
export async function writableStaffIds(db: PlanDb, tenantId: string) {
  const { limits } = await planAccess(db, tenantId);
  if (limits.staff === null) return null;
  const staff = await db.staffProfile.findMany({
    where: { tenantId, deletedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limits.staff,
    select: { id: true },
  });
  return staff.map((row) => row.id);
}
export async function assertStaffWritable(db: PlanDb, tenantId: string, id: string) {
  if (!(await db.staffProfile.findFirst({ where: { tenantId, id, deletedAt: null } })))
    throw new NotFoundError();
  const ids = await writableStaffIds(db, tenantId);
  if (ids && !ids.includes(id))
    throw new PlanLimitError(
      'This staff profile is read-only under your current plan. Upgrade or deactivate excess staff.',
    );
}
