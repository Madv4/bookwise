import { expect, it } from 'vitest';
import { equalToken, signSession, verifySession } from './crypto.js';
const claims = {
  sub: '00000000-0000-4000-8000-000000000001',
  tenantId: '00000000-0000-4000-8000-000000000002',
  role: 'ADMIN' as const,
};
it('accepts only signed standard HS256 sessions', async () => {
  const token = await signSession(claims, 'a'.repeat(32));
  expect(await verifySession(token, 'a'.repeat(32))).toEqual(claims);
  await expect(verifySession(token, 'b'.repeat(32))).rejects.toThrow();
  await expect(verifySession(token.slice(0, -5) + 'XXXXX', 'a'.repeat(32))).rejects.toThrow();
});
it('compares token digests without a length-dependent exception', () => {
  expect(equalToken('abc', 'abc')).toBe(true);
  expect(equalToken('abc', '')).toBe(false);
});
