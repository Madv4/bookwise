import { expect, it } from 'vitest';
import { serviceInputSchema } from './schemas.js';
import { serviceSchema, settingsSchema, settingsInputSchema } from './setup.js';
const id = '00000000-0000-4000-8000-000000000001';
const service = {
  id,
  tenantId: id,
  name: 'Cut',
  description: null,
  durationMinutes: 30,
  priceMinor: 100,
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  privateSecret: 'do-not-return',
};
const settings = {
  id,
  slug: 'test-tenant',
  name: 'Test',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  address: null,
  phone: null,
  bookingLeadTimeMinutes: 60,
  maxAdvanceBookingDays: 60,
  cancellationWindowHours: 24,
  slotIntervalMinutes: 15,
  autoConfirm: true,
  autoInvoiceOnComplete: true,
  businessType: 'OTHER',
  logoUrl: null,
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
it('strips persistence-only fields from service and tenant output DTOs', () => {
  const result = serviceSchema.parse(service);
  expect(result).not.toHaveProperty('createdAt');
  expect(result).not.toHaveProperty('updatedAt');
  expect(result).not.toHaveProperty('privateSecret');
  const tenant = settingsSchema.parse(settings);
  for (const field of ['businessType', 'logoUrl', 'deletedAt', 'createdAt', 'updatedAt'])
    expect(tenant).not.toHaveProperty(field);
});
it('retains strict mutation inputs despite stripping output DTOs', () => {
  expect(
    serviceInputSchema.safeParse({
      name: 'Cut',
      durationMinutes: 30,
      priceMinor: 100,
      tenantId: id,
    }).success,
  ).toBe(false);
  expect(settingsInputSchema.safeParse(settings).success).toBe(false);
});
