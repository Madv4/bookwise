import { describe, expect, it } from 'vitest';
import { actions, can, type Actor, type Action } from './policy.js';
const own = {
  tenantId: 't1',
  staffProfileId: 's1',
  customerMembershipId: 'm1',
  membershipId: 'm1',
};
const roleActions: Record<Actor['role'], readonly Action[]> = {
  ADMIN: actions,
  STAFF: [
    'appointment:read',
    'appointment:reschedule',
    'appointment:cancel',
    'appointment:status',
    'appointment:private-note',
    'invoice:pay',
    'profile:manage',
    'notification:read',
  ],
  CUSTOMER: [
    'appointment:read',
    'appointment:book',
    'appointment:reschedule',
    'appointment:cancel',
    'invoice:read',
    'profile:manage',
    'notification:read',
  ],
};
describe.each(['ADMIN', 'STAFF', 'CUSTOMER'] as const)('%s policy', (role) => {
  const actor: Actor = { id: 'm1', tenantId: 't1', role, isActive: true, staffProfileId: 's1' };
  it.each(actions)('%s checks role, active membership and tenant', (action) => {
    expect(can(actor, action, own)).toBe(roleActions[role].includes(action));
    expect(can(actor, action, { ...own, tenantId: 't2' })).toBe(false);
    expect(can({ ...actor, isActive: false }, action, own)).toBe(false);
  });
  if (role !== 'ADMIN')
    it('rejects another person’s records', () => {
      for (const action of [
        'appointment:read',
        'appointment:cancel',
        'appointment:reschedule',
        'invoice:pay',
        'invoice:read',
      ] as const)
        expect(
          can(actor, action, { ...own, staffProfileId: 's2', customerMembershipId: 'm2' }),
        ).toBe(false);
    });
});
it('allows own hours only with explicit staff permission', () => {
  expect(
    can(
      {
        id: 'm1',
        tenantId: 't1',
        role: 'STAFF',
        isActive: true,
        staffProfileId: 's1',
        canEditOwnHours: true,
      },
      'hours:manage',
      own,
    ),
  ).toBe(true);
});
