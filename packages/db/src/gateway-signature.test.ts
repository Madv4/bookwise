import { expect, it } from 'vitest';
import { signGateway, verifyGateway } from './gateway-signature.js';
it('authenticates the exact bytes and rejects tampering, malformed hashes and stale timestamps', () => {
  const body = Buffer.from('{"type":"subscription.activated"}');
  const now = 1790900000000;
  const timestamp = String(now / 1000);
  const secret = 'local-only-test-key';
  const signature = signGateway(body, timestamp, secret);
  expect(verifyGateway(body, timestamp, signature, secret, now)).toBe(true);
  expect(
    verifyGateway(Buffer.concat([body, Buffer.from(' ')]), timestamp, signature, secret, now),
  ).toBe(false);
  for (const invalid of [undefined, '', signature.slice(1), 'z'.repeat(64)])
    expect(verifyGateway(body, timestamp, invalid, secret, now)).toBe(false);
  expect(verifyGateway(body, timestamp, signature, secret, now + 301000)).toBe(false);
  expect(verifyGateway(body, timestamp, signature, secret, now - 301000)).toBe(false);
});
