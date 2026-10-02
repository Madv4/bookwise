import { createHmac, timingSafeEqual } from 'node:crypto';
export function signGateway(body: string | Buffer, timestamp: string, secret: string) {
  return createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(body)
    .digest('hex');
}
export function verifyGateway(
  body: Buffer,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string,
  now = Date.now(),
) {
  if (
    !timestamp ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300 ||
    !signature ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(signature, 'hex'),
    Buffer.from(signGateway(body, timestamp, secret), 'hex'),
  );
}
