import { initTRPC, TRPCError } from '@trpc/server';
import type { CreateExpressContextOptions } from '@trpc/server/adapters/express';
import superjson from 'superjson';
import { rawDb, getTenantDb } from '@bookwise/db';
import { AppError, type Actor, UnauthorizedError, ForbiddenError } from '@bookwise/shared';
import { env, logger } from './config.js';
import { verifySession } from './modules/auth/crypto.js';
import { rateLimit } from './rate-limit.js';
export interface ProcedureMeta {
  access: 'public' | 'identity' | 'tenant';
  roles?: Actor['role'][];
}
export async function authenticateBearer(authorization: string | undefined) {
  let identity: { userId: string; actor: Actor } | null = null;
  const bearer = authorization?.match(/^Bearer (.+)$/)?.[1];
  if (authorization && !bearer) throw new UnauthorizedError();
  if (bearer) {
    try {
      const claims = await verifySession(bearer, env.AUTH_SECRET);
      // Authentication boundary rechecks current membership; JWT role is never authoritative.
      const member = await rawDb.membership.findUnique({
        where: { userId_tenantId: { userId: claims.sub, tenantId: claims.tenantId } },
        include: { staff: true, tenant: { select: { deletedAt: true } } },
      });
      if (!member?.isActive || member.tenant.deletedAt) throw new UnauthorizedError();
      identity = {
        userId: claims.sub,
        actor: {
          id: member.id,
          tenantId: member.tenantId,
          role: member.role,
          isActive: member.isActive,
          staffProfileId: member.staff?.id,
          canEditOwnHours: member.staff?.canEditOwnHours,
        },
      };
    } catch {
      throw new UnauthorizedError();
    }
  }
  return identity;
}
export async function createContext({ req, res }: CreateExpressContextOptions) {
  try {
    const identity = await authenticateBearer(req.headers.authorization);
    return { identity, ip: req.ip ?? 'unknown', requestId: String(req.id), res };
  } catch {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Please sign in again' });
  }
}
export type Context = Awaited<ReturnType<typeof createContext>>;
const t = initTRPC
  .context<Context>()
  .meta<ProcedureMeta>()
  .create({
    transformer: superjson,
    errorFormatter({ shape }) {
      return { ...shape, data: { code: shape.data.code, httpStatus: shape.data.httpStatus } };
    },
  });
export const router = t.router;
const base = t.procedure.use(async ({ ctx, next }) => {
  try {
    await rateLimit(`ip:${ctx.ip}`, 120);
    const result = await next();
    if (!result.ok)
      throw result.error.cause instanceof AppError ? result.error.cause : result.error;
    return result;
  } catch (error) {
    if (error instanceof AppError) {
      const code =
        (
          {
            400: 'BAD_REQUEST',
            401: 'UNAUTHORIZED',
            403: 'FORBIDDEN',
            404: 'NOT_FOUND',
            409: 'CONFLICT',
            429: 'TOO_MANY_REQUESTS',
          } as const
        )[error.httpStatus as 400] ?? 'INTERNAL_SERVER_ERROR';
      throw new TRPCError({ code, message: error.message, cause: error });
    }
    if (error instanceof TRPCError && error.code !== 'INTERNAL_SERVER_ERROR') throw error;
    logger.error({ err: error, requestId: ctx.requestId }, 'Procedure failed');
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong' });
  }
});
export const publicProcedure = base.meta({ access: 'public' });
export const identityProcedure = base.meta({ access: 'identity' }).use(({ ctx, next }) => {
  if (!ctx.identity) throw new UnauthorizedError();
  return next({ ctx: { ...ctx, identity: ctx.identity } });
});
export const tenantProcedure = identityProcedure.meta({ access: 'tenant' }).use(({ ctx, next }) =>
  next({
    ctx: { ...ctx, actor: ctx.identity.actor, db: getTenantDb(ctx.identity.actor.tenantId) },
  }),
);
export const adminProcedure = tenantProcedure
  .meta({ access: 'tenant', roles: ['ADMIN'] })
  .use(({ ctx, next }) => {
    if (ctx.actor.role !== 'ADMIN') throw new ForbiddenError();
    return next({ ctx });
  });
