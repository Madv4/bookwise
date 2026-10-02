import { Prisma, PrismaClient } from '@prisma/client';
import { ForbiddenError, idSchema } from '@bookwise/shared';
import { rawDb } from './index.js';

const ownedModels = new Set(
  Prisma.dmmf.datamodel.models
    .filter((model) => model.fields.some((field) => field.name === 'tenantId' && field.isRequired))
    .map((model) => model.name),
);
const relations = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name,
    new Set(model.fields.filter((field) => field.kind === 'object').map((field) => field.name)),
  ]),
);
const reads = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);
export function scopeArgs(
  model: string | undefined,
  operation: string,
  input: unknown,
  tenantId: string,
): Record<string, unknown> {
  if (!model) throw new ForbiddenError(); // Raw SQL is never available to ordinary services.
  const args = { ...(input as Record<string, unknown>) };
  if (!ownedModels.has(model)) {
    // Plans are a public, immutable catalog for tenant-scoped callers.
    if (model === 'Plan' && reads.has(operation)) {
      // A global catalog read must never include its cross-tenant subscription relation.
      for (const value of [args.include, args.select]) {
        if (
          value &&
          Object.keys(value).some((key) => key === '_count' || relations.get(model)?.has(key))
        )
          throw new ForbiddenError();
      }
      return args;
    }
    if (model !== 'Tenant' || (!reads.has(operation) && operation !== 'update'))
      throw new ForbiddenError();
    args.where = { id: tenantId, AND: args.where ?? {} };
    if (operation === 'update') {
      const record = args.data as Record<string, unknown>;
      for (const key of Object.keys(record))
        if (key === 'id' || relations.get(model)?.has(key)) throw new ForbiddenError();
    }
    return args;
  }
  if (
    reads.has(operation) ||
    ['update', 'updateMany', 'delete', 'deleteMany', 'upsert', 'updateManyAndReturn'].includes(
      operation,
    )
  ) {
    args.where = { ...(args.where as Record<string, unknown>), tenantId };
  }
  function data(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ForbiddenError();
    const record = value as Record<string, unknown>;
    if ('tenantId' in record && record.tenantId !== tenantId) throw new ForbiddenError();
    // Nested writes bypass top-level query extensions: forbid them, use scoped operations in a transaction.
    for (const key of Object.keys(record))
      if (relations.get(model!)?.has(key)) throw new ForbiddenError();
    if (
      'id' in record &&
      ['update', 'updateMany', 'upsert', 'updateManyAndReturn'].includes(operation)
    )
      throw new ForbiddenError();
    return { ...record, tenantId };
  }
  if (['create', 'update', 'updateMany', 'updateManyAndReturn'].includes(operation))
    args.data = data(args.data);
  else if (['createMany', 'createManyAndReturn'].includes(operation))
    args.data = (Array.isArray(args.data) ? args.data : [args.data]).map(data);
  else if (operation === 'upsert') {
    args.create = data(args.create);
    args.update = data(args.update);
  } else if (!reads.has(operation) && !['delete', 'deleteMany'].includes(operation))
    throw new ForbiddenError();
  return args;
}
export function getTenantDb(tenantId: string, client: PrismaClient = rawDb) {
  idSchema.parse(tenantId);
  return client.$extends({
    name: 'tenant-scope',
    query: {
      $allOperations({ model, operation, args, query }) {
        return query(scopeArgs(model, operation, args, tenantId) as typeof args);
      },
    },
  });
}
export type TenantDb = ReturnType<typeof getTenantDb>;
