import { z } from 'zod';
import { credentialsSchema, signupSchema, idSchema, roleSchema } from '@bookwise/shared';
import { rawDb } from '@bookwise/db';
import {
  router,
  publicProcedure,
  identityProcedure,
  tenantProcedure,
  adminProcedure,
} from '../../trpc.js';
import { inviteStaff, acceptInvite } from './invites.js';
import { customerSignup, customerSignupSchema } from './customer.js';
import { login, signup, requestToken, consumeToken, switchTenant } from './service.js';
const tokenOutput = z.object({ token: z.string() });
export const authRouter = router({
  customerSignup: publicProcedure
    .input(customerSignupSchema)
    .output(tokenOutput)
    .mutation(({ input }) => customerSignup(input)),
  invite: adminProcedure
    .input(
      z
        .object({ email: z.string().email().max(254), name: z.string().trim().min(1).max(120) })
        .strict(),
    )
    .output(z.object({ ok: z.literal(true) }))
    .mutation(({ ctx, input }) =>
      inviteStaff(ctx.actor.id, ctx.actor.tenantId, input.email, input.name),
    ),
  acceptInvite: publicProcedure
    .input(
      z
        .object({ token: z.string().min(32).max(256), password: z.string().min(10).max(128) })
        .strict(),
    )
    .output(tokenOutput)
    .mutation(({ input }) => acceptInvite(input.token, input.password)),
  signup: publicProcedure
    .input(signupSchema)
    .output(tokenOutput)
    .mutation(({ input }) => signup(input)),
  login: publicProcedure
    .input(credentialsSchema)
    .output(tokenOutput)
    .mutation(({ input }) => login(input)),
  requestToken: publicProcedure
    .input(
      z
        .object({ email: z.string().email(), type: z.enum(['MAGIC_LINK', 'PASSWORD_RESET']) })
        .strict(),
    )
    .output(z.object({ ok: z.literal(true) }))
    .mutation(({ input }) => requestToken(input.email, input.type)),
  consumeToken: publicProcedure
    .input(
      z
        .object({
          token: z.string().min(32).max(256),
          type: z.enum(['MAGIC_LINK', 'PASSWORD_RESET', 'EMAIL_VERIFY']),
          password: z.string().min(10).max(128).optional(),
        })
        .strict(),
    )
    .output(tokenOutput)
    .mutation(({ input }) => consumeToken(input.token, input.type, input.password)),
  switchTenant: identityProcedure
    .input(z.object({ tenantId: idSchema }).strict())
    .output(tokenOutput)
    .mutation(({ ctx, input }) => switchTenant(ctx.identity.userId, input.tenantId)),
  memberships: identityProcedure
    .input(
      z.object({
        cursor: idSchema.optional(),
        limit: z.number().int().min(1).max(100).default(25),
      }),
    )
    .output(
      z.object({
        items: z.array(
          z.object({
            id: idSchema,
            tenantId: idSchema,
            role: roleSchema,
            name: z.string(),
            slug: z.string(),
          }),
        ),
        nextCursor: idSchema.nullable(),
      }),
    )
    .query(async ({ ctx, input }) => {
      // Identity endpoint: memberships are always filtered to the authenticated user.
      const rows = await rawDb.membership.findMany({
        where: { userId: ctx.identity.userId, isActive: true, tenant: { deletedAt: null } },
        orderBy: { id: 'asc' },
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        include: { tenant: { select: { name: true, slug: true } } },
      });
      const more = rows.length > input.limit;
      const items = rows.slice(0, input.limit);
      return {
        items: items.map((row) => ({
          id: row.id,
          tenantId: row.tenantId,
          role: row.role,
          name: row.tenant.name,
          slug: row.tenant.slug,
        })),
        nextCursor: more ? items.at(-1)!.id : null,
      };
    }),
  me: tenantProcedure
    .input(z.object({}).strict())
    .output(z.object({ membershipId: idSchema, tenantId: idSchema, role: roleSchema }))
    .query(({ ctx }) => ({
      membershipId: ctx.actor.id,
      tenantId: ctx.actor.tenantId,
      role: ctx.actor.role,
    })),
});
