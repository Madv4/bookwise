import { z } from 'zod';
import { hash, compare } from 'bcryptjs';
import { rawDb } from '@bookwise/db';
import { NotFoundError, UnauthorizedError, slugSchema } from '@bookwise/shared';
import { rateLimit } from '../../rate-limit.js';
import { signSession, tokenHash } from './crypto.js';
import { env } from '../../config.js';
export const customerSignupSchema = z
  .object({
    slug: slugSchema,
    name: z.string().trim().min(1).max(120),
    email: z.string().email().max(254),
    password: z.string().min(10).max(128),
  })
  .strict();
// Customer identity creation is auth's explicit global-to-tenant boundary.
export async function customerSignup(input: z.infer<typeof customerSignupSchema>) {
  const data = customerSignupSchema.parse(input);
  const email = data.email.toLowerCase();
  await rateLimit(`customer-signup:${tokenHash(email)}`, 5, 3600000);
  const tenant = await rawDb.tenant.findUnique({ where: { slug: data.slug, deletedAt: null } });
  if (!tenant) throw new NotFoundError();
  const passwordHash = await hash(data.password, 12);
  const member = await rawDb.$transaction(async (tx) => {
    let user = await tx.user.findUnique({ where: { email } });
    if (user) {
      if (!user.passwordHash || !(await compare(data.password, user.passwordHash)))
        throw new UnauthorizedError();
    } else user = await tx.user.create({ data: { email, name: data.name, passwordHash } });
    const existing = await tx.membership.findUnique({
      where: { userId_tenantId: { userId: user.id, tenantId: tenant.id } },
    });
    if (existing && !existing.isActive) throw new UnauthorizedError();
    return (
      existing ??
      tx.membership.create({ data: { userId: user.id, tenantId: tenant.id, role: 'CUSTOMER' } })
    );
  });
  return {
    token: await signSession(
      { sub: member.userId, tenantId: member.tenantId, role: member.role },
      env.AUTH_SECRET,
    ),
  };
}
