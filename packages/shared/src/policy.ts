import type { z } from 'zod';
import { roleSchema } from './schemas.js';
export type Role = z.infer<typeof roleSchema>;
export const actions = [
  'tenant:manage',
  'staff:manage',
  'service:manage',
  'hours:manage',
  'appointment:read',
  'appointment:book',
  'appointment:reschedule',
  'appointment:cancel',
  'appointment:status',
  'appointment:private-note',
  'invoice:read',
  'invoice:pay',
  'analytics:read',
  'billing:manage',
  'developers:manage',
  'profile:manage',
  'notification:read',
] as const;
export type Action = (typeof actions)[number];
export interface Actor {
  id: string;
  tenantId: string;
  role: Role;
  isActive: boolean;
  staffProfileId?: string | undefined;
  canEditOwnHours?: boolean | undefined;
}
export interface Resource {
  tenantId: string;
  staffProfileId?: string | undefined;
  customerMembershipId?: string | null | undefined;
  membershipId?: string | undefined;
}
export function can(actor: Actor, action: Action, resource?: Resource): boolean {
  if (!actor.isActive || (resource && resource.tenantId !== actor.tenantId)) return false;
  if (actor.role === 'ADMIN') return true;
  if (action === 'profile:manage' || action === 'notification:read')
    return !resource || resource.membershipId === actor.id;
  if (actor.role === 'STAFF') {
    if (!resource || !actor.staffProfileId || resource.staffProfileId !== actor.staffProfileId)
      return false;
    if (action === 'hours:manage') return actor.canEditOwnHours === true;
    return [
      'appointment:read',
      'appointment:reschedule',
      'appointment:cancel',
      'appointment:status',
      'appointment:private-note',
      'invoice:pay',
    ].includes(action);
  }
  if (action === 'appointment:book') return true;
  return (
    !!resource &&
    resource.customerMembershipId === actor.id &&
    ['appointment:read', 'appointment:reschedule', 'appointment:cancel', 'invoice:read'].includes(
      action,
    )
  );
}
