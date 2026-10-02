import { rawDb, getTenantDb } from '@bookwise/db';
import { NotFoundError, slugSchema } from '@bookwise/shared';
// Public tenancy resolution is an authentication boundary: only a validated public slug selects a tenant.
export async function publicScope(slug: string) {
  slugSchema.parse(slug);
  const tenant = await rawDb.tenant.findUnique({
    where: { slug, deletedAt: null },
    select: { id: true },
  });
  if (!tenant) throw new NotFoundError();
  return { db: getTenantDb(tenant.id), tenantId: tenant.id };
}
