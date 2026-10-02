import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { SignJWT, jwtVerify } from 'jose';
import superjson from 'superjson';
import { readEnv, idSchema, roleSchema } from '@bookwise/shared';
import { z } from 'zod';
const claimsSchema = z.object({ sub: idSchema, tenantId: idSchema, role: roleSchema });
export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const env = readEnv();
  const key = new TextEncoder().encode(env.AUTH_SECRET);
  async function verify(token: string) {
    return claimsSchema.parse(
      (
        await jwtVerify(token, key, {
          algorithms: ['HS256'],
          issuer: 'bookwise',
          audience: 'bookwise-api',
        })
      ).payload,
    );
  }
  return {
    secret: env.AUTH_SECRET,
    trustHost: true,
    session: { strategy: 'jwt', maxAge: 8 * 3600 },
    pages: { signIn: '/login' },
    providers: [
      Credentials({
        credentials: { email: {}, password: {}, accessToken: {} },
        async authorize(credentials) {
          try {
            let token: string;
            if (typeof credentials.accessToken === 'string') token = credentials.accessToken;
            else {
              const response = await fetch(`${env.API_URL}/trpc/auth.login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(
                  superjson.serialize({ email: credentials.email, password: credentials.password }),
                ),
              });
              if (!response.ok) return null;
              const body = z
                .object({ result: z.object({ data: z.unknown() }) })
                .parse(await response.json());
              token = z
                .object({ token: z.string() })
                .parse(
                  superjson.deserialize(
                    body.result.data as Parameters<typeof superjson.deserialize>[0],
                  ),
                ).token;
            }
            const claims = await verify(token);
            return { id: claims.sub, tenantId: claims.tenantId, role: claims.role };
          } catch {
            return null;
          }
        },
      }),
    ],
    jwt: {
      async encode({ token }) {
        if (!token) return '';
        return new SignJWT(claimsSchema.parse(token))
          .setProtectedHeader({ alg: 'HS256' })
          .setIssuer('bookwise')
          .setAudience('bookwise-api')
          .setIssuedAt()
          .setExpirationTime('8h')
          .sign(key);
      },
      async decode({ token }) {
        if (!token) return null;
        try {
          return (
            await jwtVerify(token, key, {
              algorithms: ['HS256'],
              issuer: 'bookwise',
              audience: 'bookwise-api',
            })
          ).payload;
        } catch {
          return null;
        }
      },
    },
    callbacks: {
      jwt({ token, user }) {
        if (user) {
          token.sub = idSchema.parse(user.id);
          token.tenantId = user.tenantId;
          token.role = user.role;
        }
        return token;
      },
      async session({ session, token }) {
        const claims = claimsSchema.parse(token);
        session.user.id = claims.sub;
        session.user.tenantId = claims.tenantId;
        session.user.role = claims.role;
        session.accessToken = await new SignJWT(claims)
          .setProtectedHeader({ alg: 'HS256' })
          .setIssuer('bookwise')
          .setAudience('bookwise-api')
          .setIssuedAt()
          .setExpirationTime('15m')
          .sign(key);
        return session;
      },
    },
  };
});
