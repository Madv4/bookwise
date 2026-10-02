import { rawDb } from '@bookwise/db';
import { invalidateAnalytics } from '../analytics/cache.js';
import {
  ForbiddenError,
  PlanLimitError,
  UnauthorizedError,
  planLimitsSchema,
} from '@bookwise/shared';
import { hash } from 'bcryptjs';
import { z } from 'zod';
import { randomToken, tokenHash, signSession } from './crypto.js';
import { env } from '../../config.js';
// Invitation acceptance is an auth operation spanning global identities and tenant memberships.
export async function inviteStaff(actorId: string, tenantId: string, email: string, name: string) {
  const token = randomToken();
  await rawDb.$transaction(async (tx) => {
    const actor = await tx.membership.findFirst({
      where: { id: actorId, tenantId, role: 'ADMIN', isActive: true },
    });
    if (!actor) throw new ForbiddenError();
    const user = await tx.user.upsert({
      where: { email: email.toLowerCase() },
      create: { email: email.toLowerCase(), name },
      update: {},
    });
    await tx.authToken.create({
      data: {
        userId: user.id,
        tenantId,
        type: 'STAFF_INVITE',
        tokenHash: tokenHash(token),
        payload: { name },
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    await tx.outbox.create({
      data: {
        tenantId,
        queue: 'notifications',
        jobId: `invite-${tokenHash(token)}`,
        payload: { kind: 'auth', email: user.email, name, type: 'STAFF_INVITE', token },
      },
    });
    await tx.auditLog.create({
      data: {
        tenantId,
        actorMembershipId: actorId,
        action: 'staff.invited',
        entityType: 'User',
        entityId: user.id,
        metadata: {},
      },
    });
  });
  return { ok: true as const };
}
export async function acceptInvite(token: string, password: string) {
  z.string().min(10).max(128).parse(password);
  const passwordHash = await hash(password, 12);
  const result = await rawDb.$transaction(async (tx) => {
    const invitation = await tx.authToken.findUnique({
      where: { tokenHash: tokenHash(token) },
      include: { user: true },
    });
    if (
      !invitation ||
      invitation.type !== 'STAFF_INVITE' ||
      !invitation.tenantId ||
      invitation.usedAt ||
      +invitation.expiresAt < Date.now()
    )
      throw new UnauthorizedError();
    const tenantId = invitation.tenantId;
    // Serialize membership allocation so simultaneous invitations cannot exceed the staff limit.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${tenantId}, 0))`;
    const subscription = await tx.subscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (!subscription) throw new ForbiddenError();
    const limits = planLimitsSchema.parse(subscription.plan.limits);
    const count = await tx.staffProfile.count({ where: { tenantId, deletedAt: null } });
    if (limits.staff !== null && count >= limits.staff)
      throw new PlanLimitError('Your plan does not allow another staff member');
    const claimed = await tx.authToken.updateMany({
      where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw new UnauthorizedError();
    // Existing accounts must prove their current password; invitations never reset their password.
    if (invitation.user.passwordHash) {
      const { compare } = await import('bcryptjs');
      if (!(await compare(password, invitation.user.passwordHash))) throw new UnauthorizedError();
    } else
      await tx.user.update({
        where: { id: invitation.userId },
        data: { passwordHash, emailVerifiedAt: new Date() },
      });
    const existing = await tx.membership.findUnique({
      where: { userId_tenantId: { userId: invitation.userId, tenantId } },
    });
    if (existing && existing.role !== 'STAFF') throw new ForbiddenError();
    const membership = await tx.membership.upsert({
      where: { userId_tenantId: { userId: invitation.userId, tenantId } },
      create: { tenantId, userId: invitation.userId, role: 'STAFF' },
      update: { isActive: true },
    });
    await tx.staffProfile.upsert({
      where: { membershipId: membership.id },
      create: { tenantId, membershipId: membership.id, displayName: invitation.user.name },
      update: { deletedAt: null, isBookable: true },
    });
    return { sub: invitation.userId, tenantId, role: 'STAFF' as const };
  });
  await invalidateAnalytics(result.tenantId);
  return { token: await signSession(result, env.AUTH_SECRET) };
}
