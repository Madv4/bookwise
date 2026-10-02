import { PrismaClient } from '@prisma/client';
// Infrastructure root. Only auth, webhook and worker composition may access this raw client.
export const rawDb = new PrismaClient();
export { Prisma } from '@prisma/client';
export { getTenantDb, type TenantDb } from './tenant.js';

export * from './plans.js';
export * from './gateway-signature.js';
export * from './webhook-security.js';
