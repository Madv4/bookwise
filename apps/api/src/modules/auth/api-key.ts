import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { getTenantDb, rawDb } from '@bookwise/db';
import { UnauthorizedError, ForbiddenError, type Actor, type apiScopes } from '@bookwise/shared';
import { enforceApiLimit } from '../billing/api-limit.js';
export async function authenticateApiKey(
  req: Request,
  res: Response,
  scope: (typeof apiScopes)[number],
) {
  const token = req.get('Authorization')?.match(/^Bearer (bw_[A-Za-z0-9_-]{43})$/)?.[1];
  if (!token) throw new UnauthorizedError();
  // API-key authentication is the global identity boundary. All subsequent access is scoped.
  const key = await rawDb.apiKey.findUnique({
    where: { keyHash: createHash('sha256').update(token).digest('hex') },
    include: {
      tenant: { select: { deletedAt: true } },
      createdBy: { select: { id: true, isActive: true, role: true } },
    },
  });
  if (
    !key ||
    key.revokedAt ||
    key.tenant.deletedAt ||
    !key.createdBy.isActive ||
    key.createdBy.role !== 'ADMIN'
  )
    throw new UnauthorizedError();
  if (!key.scopes.includes(scope)) throw new ForbiddenError();
  const db = getTenantDb(key.tenantId);
  await enforceApiLimit(db, key.tenantId, key.id, res);
  const used = await db.apiKey.updateMany({
    where: { id: key.id, revokedAt: null },
    data: { lastUsedAt: new Date() },
  });
  if (!used.count) throw new UnauthorizedError();
  const actor: Actor = {
    id: key.createdBy.id,
    tenantId: key.tenantId,
    isActive: true,
    role: 'ADMIN',
  };
  res.setHeader('Cache-Control', 'private, no-store');
  return { db, actor, tenantId: key.tenantId };
}
