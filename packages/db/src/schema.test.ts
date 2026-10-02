import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const models = [...schema.matchAll(/model (\w+) \{([\s\S]*?)\n\}/g)];
const globalModels = new Set(['User', 'Tenant', 'Plan', 'AuthToken']);
describe('schema invariants', () => {
  it('has every required model', () => {
    const names = models.map((match) => match[1]);
    for (const name of [
      'User',
      'Tenant',
      'Membership',
      'StaffProfile',
      'Service',
      'StaffService',
      'WorkingHours',
      'BreakTime',
      'TimeOff',
      'Appointment',
      'Invoice',
      'InvoiceCounter',
      'ReminderLog',
      'Notification',
      'Plan',
      'Subscription',
      'GatewaySubscription',
      'GatewayPayment',
      'GatewayEvent',
      'BillingEvent',
      'ApiKey',
      'WebhookEndpoint',
      'WebhookDelivery',
      'AuditLog',
      'UsageCounter',
      'AuthToken',
      'Outbox',
    ])
      expect(names).toContain(name);
  });
  it.each(models.map((match) => [match[1]!, match[2]!] as const))(
    '%s has timestamps and tenant-leading indexes where required',
    (name, body) => {
      expect(body).toMatch(/createdAt\s+DateTime/);
      expect(body).toMatch(/updatedAt\s+DateTime/);
      for (const line of body.split('\n').filter((line) => /\bDateTime\??\b/.test(line)))
        expect(line).toContain('@db.Timestamptz(3)');
      if (!globalModels.has(name)) {
        expect(body).toMatch(/tenantId\s+String\s/);
        expect(body).toContain('@@index([tenantId');
      }
    },
  );
});
