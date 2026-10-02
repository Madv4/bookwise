import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import { idSchema, roleSchema } from '@bookwise/shared';
export const claimsSchema = z.object({ sub: idSchema, tenantId: idSchema, role: roleSchema });
export type Claims = z.infer<typeof claimsSchema>;
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export function equalToken(a: string, b: string) {
  return timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  );
}
export async function signSession(claims: Claims, secret: string) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer('bookwise')
    .setAudience('bookwise-api')
    .setExpirationTime('8h')
    .sign(new TextEncoder().encode(secret));
}
export async function verifySession(token: string, secret: string): Promise<Claims> {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
    algorithms: ['HS256'],
    issuer: 'bookwise',
    audience: 'bookwise-api',
  });
  return claimsSchema.parse(payload);
}
