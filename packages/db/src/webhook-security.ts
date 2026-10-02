import { createHash } from 'node:crypto';
import { ValidationError } from '@bookwise/shared';
export function webhookUrl(value: string, allowedOrigins: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ValidationError('Invalid webhook URL');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    !allowedOrigins
      .split(',')
      .map((v) => v.trim())
      .includes(url.origin)
  )
    throw new ValidationError('Webhook destination must use an operator-allowed local origin');
  return url.toString();
}
export function stableWebhookId(value: string) {
  const hex = createHash('sha256').update(value).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
