import { PrismaClient } from '@prisma/client';
import { FREE_LIMITS, PRO_LIMITS } from '@bookwise/shared';
// Seed is an explicit cross-tenant infrastructure operation.
const db = new PrismaClient();
try {
  for (const plan of [
    { key: 'FREE' as const, name: 'Free', priceMinor: 0, interval: 'month', limits: FREE_LIMITS },
    { key: 'PRO' as const, name: 'Pro', priceMinor: 99900, interval: 'month', limits: PRO_LIMITS },
  ])
    await db.plan.upsert({ where: { key: plan.key }, create: plan, update: plan });
} finally {
  await db.$disconnect();
}
