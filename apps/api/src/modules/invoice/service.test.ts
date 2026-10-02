import { describe, expect, it } from 'vitest';
import { can, type Actor, invoicePaymentSchema } from '@bookwise/shared';
import { invoiceVisibility } from './service.js';
const actor: Actor = { id: 'member-a', tenantId: 'tenant-a', role: 'CUSTOMER', isActive: true };
describe('invoice authorization', () => {
  it('filters customer lists to the owning membership', () =>
    expect(invoiceVisibility(actor)).toEqual({ appointment: { customerMembershipId: actor.id } }));
  it('filters staff payment lists to their calendar and denies missing staff profiles', () => {
    expect(invoiceVisibility({ ...actor, role: 'STAFF', staffProfileId: 'staff-a' })).toEqual({
      appointment: { staffProfileId: 'staff-a' },
    });
    expect(() => invoiceVisibility({ ...actor, role: 'STAFF' })).toThrow();
  });
  it('never allows a customer to record payment or staff to download invoices', () => {
    const resource = {
      tenantId: actor.tenantId,
      customerMembershipId: actor.id,
      staffProfileId: 'staff-a',
    };
    expect(can(actor, 'invoice:pay', resource)).toBe(false);
    expect(
      can({ ...actor, role: 'STAFF', staffProfileId: 'staff-a' }, 'invoice:read', resource),
    ).toBe(false);
    expect(
      can({ ...actor, role: 'STAFF', staffProfileId: 'staff-a' }, 'invoice:pay', resource),
    ).toBe(true);
    expect(
      can({ ...actor, role: 'STAFF', staffProfileId: 'staff-b' }, 'invoice:pay', resource),
    ).toBe(false);
  });
  it('denies inactive membership lists and tenant or amount injection', () => {
    expect(() => invoiceVisibility({ ...actor, isActive: false })).toThrow();
    expect(
      invoicePaymentSchema.safeParse({
        id: '00000000-0000-4000-8000-000000000001',
        method: 'CASH',
        totalMinor: 1,
      }).success,
    ).toBe(false);
  });
});
