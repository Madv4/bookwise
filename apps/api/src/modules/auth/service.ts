import { rawDb, Prisma } from '@bookwise/db';
import { hash, compare } from 'bcryptjs';
import { DateTime } from 'luxon';
import { z } from 'zod';
import {
  signupSchema,
  credentialsSchema,
  UnauthorizedError,
  ConflictError,
  FREE_LIMITS,
  NotFoundError,
} from '@bookwise/shared';
import { env, redis } from '../../config.js';
import { rateLimit } from '../../rate-limit.js';
import { randomToken, tokenHash, signSession, type Claims } from './crypto.js';

// Auth is the cross-tenant identity boundary. Every membership lookup verifies userId and isActive.
export async function signup(input: z.infer<typeof signupSchema>) {
  const data = signupSchema.parse(input);
  const email = data.email.toLowerCase();
  await rateLimit(`signup:${tokenHash(email)}`, 5, 3600000);
  const passwordHash = await hash(data.password, 12);
  const verifyToken = randomToken();
  try {
    const result = await rawDb.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, name: data.name, passwordHash } });
      const tenant = await tx.tenant.create({
        data: {
          name: data.businessName,
          slug: data.slug,
          timezone: data.timezone,
          businessType: data.businessType,
        },
      });
      const membership = await tx.membership.create({
        data: { tenantId: tenant.id, userId: user.id, role: 'ADMIN' },
      });
      const staff = await tx.staffProfile.create({
        data: { tenantId: tenant.id, membershipId: membership.id, displayName: user.name },
      });
      await tx.workingHours.createMany({
        data: [1, 2, 3, 4, 5].map((weekday) => ({
          tenantId: tenant.id,
          staffProfileId: staff.id,
          weekday,
          startTime: '09:00',
          endTime: '17:00',
        })),
      });
      await tx.plan.upsert({
        where: { key: 'FREE' },
        create: { key: 'FREE', name: 'Free', priceMinor: 0, limits: FREE_LIMITS },
        update: {},
      });
      const now = DateTime.now().setZone(tenant.timezone);
      await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planKey: 'FREE',
          currentPeriodStart: now.startOf('month').toJSDate(),
          currentPeriodEnd: now.plus({ months: 1 }).startOf('month').toJSDate(),
        },
      });
      await tx.authToken.create({
        data: {
          userId: user.id,
          tenantId: tenant.id,
          type: 'EMAIL_VERIFY',
          tokenHash: tokenHash(verifyToken),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await tx.outbox.create({
        data: {
          tenantId: tenant.id,
          queue: 'notifications',
          jobId: `verify-${user.id}-${tokenHash(verifyToken)}`,
          payload: {
            kind: 'auth',
            email,
            name: user.name,
            type: 'EMAIL_VERIFY',
            token: verifyToken,
          },
        },
      });
      return { userId: user.id, tenantId: tenant.id };
    });
    return {
      token: await signSession(
        { sub: result.userId, tenantId: result.tenantId, role: 'ADMIN' },
        env.AUTH_SECRET,
      ),
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new ConflictError('ACCOUNT_EXISTS', 'Email or booking address is already in use');
    throw error;
  }
}
export async function login(input: z.infer<typeof credentialsSchema>) {
  const data = credentialsSchema.parse(input);
  const email = data.email.toLowerCase();
  const key = `login-failures:${tokenHash(email)}`;
  await rateLimit(`login:${tokenHash(email)}`, 10, 900000);
  if (Number(await redis.get(key)) >= 5) throw new UnauthorizedError();
  const user = await rawDb.user.findUnique({
    where: { email },
    include: { memberships: { where: { isActive: true }, orderBy: { createdAt: 'asc' }, take: 1 } },
  });
  // Fixed work for unknown identities limits account enumeration through timing.
  const valid = await compare(
    data.password,
    user?.passwordHash ?? '$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW',
  );
  const membership = user?.memberships[0];
  if (!valid || !user || !membership) {
    await redis.multi().incr(key).expire(key, 900).exec();
    throw new UnauthorizedError();
  }
  await redis.del(key);
  return {
    token: await signSession(
      { sub: user.id, tenantId: membership.tenantId, role: membership.role },
      env.AUTH_SECRET,
    ),
  };
}
export async function switchTenant(userId: string, tenantId: string) {
  const member = await rawDb.membership.findUnique({
    where: { userId_tenantId: { userId, tenantId } },
  });
  if (!member?.isActive) throw new NotFoundError();
  return {
    token: await signSession({ sub: userId, tenantId, role: member.role }, env.AUTH_SECRET),
  };
}
export async function requestToken(emailInput: string, type: 'MAGIC_LINK' | 'PASSWORD_RESET') {
  const email = z.string().email().parse(emailInput).toLowerCase();
  await rateLimit(`token:${tokenHash(email)}`, 3, 3600000);
  const user = await rawDb.user.findUnique({
    where: { email },
    include: { memberships: { where: { isActive: true }, orderBy: { createdAt: 'asc' }, take: 1 } },
  });
  const member = user?.memberships[0];
  if (user && member) {
    const token = randomToken();
    await rawDb.$transaction(async (tx) => {
      await tx.authToken.create({
        data: {
          userId: user.id,
          tenantId: member.tenantId,
          type,
          tokenHash: tokenHash(token),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await tx.outbox.create({
        data: {
          tenantId: member.tenantId,
          queue: 'notifications',
          jobId: `auth-${tokenHash(token)}`,
          payload: { kind: 'auth', email, name: user.name, type, token },
        },
      });
    });
  }
  return { ok: true as const }; // Same public result for unknown email addresses.
}
export async function consumeToken(
  token: string,
  type: 'MAGIC_LINK' | 'PASSWORD_RESET' | 'EMAIL_VERIFY',
  password?: string,
) {
  const passwordHash =
    type === 'PASSWORD_RESET'
      ? await hash(z.string().min(10).max(128).parse(password), 12)
      : undefined;
  const result = await rawDb.$transaction(async (tx) => {
    const found = await tx.authToken.findUnique({ where: { tokenHash: tokenHash(token) } });
    if (!found || found.type !== type || found.usedAt || +found.expiresAt <= Date.now())
      throw new UnauthorizedError();
    const claimed = await tx.authToken.updateMany({
      where: { id: found.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw new UnauthorizedError();
    if (passwordHash) await tx.user.update({ where: { id: found.userId }, data: { passwordHash } });
    if (type === 'EMAIL_VERIFY' || type === 'MAGIC_LINK')
      await tx.user.update({ where: { id: found.userId }, data: { emailVerifiedAt: new Date() } });
    if (!found.tenantId) throw new UnauthorizedError();
    const member = await tx.membership.findUnique({
      where: { userId_tenantId: { userId: found.userId, tenantId: found.tenantId } },
    });
    if (!member?.isActive) throw new UnauthorizedError();
    return { sub: found.userId, tenantId: member.tenantId, role: member.role } satisfies Claims;
  });
  return { token: await signSession(result, env.AUTH_SECRET) };
}
