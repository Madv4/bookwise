import { describe, expect, it } from 'vitest';
import { scopeArgs } from './tenant.js';
describe('tenant query boundary', () => {
  it('preserves foreign tenant IDs as unsatisfiable predicates and rejects tenant ID edits', () => {
    expect(scopeArgs('Tenant', 'findUnique', { where: { id: 'other' } }, 'mine').where).toEqual({
      id: 'mine',
      AND: { id: 'other' },
    });
    expect(() => scopeArgs('Tenant', 'update', { data: { id: 'other' } }, 'mine')).toThrow();
  });
  it.each([
    'findUnique',
    'findFirst',
    'findMany',
    'count',
    'aggregate',
    'groupBy',
    'delete',
    'deleteMany',
  ])('%s always constrains tenant', (operation) => {
    const args = scopeArgs(
      'Appointment',
      operation,
      { where: { tenantId: 'other', OR: [{ id: 'victim' }, {}] } },
      'mine',
    );
    expect(args.where).toEqual({ tenantId: 'mine', OR: [{ id: 'victim' }, {}] });
  });
  it.each(['create', 'update', 'updateMany'])(
    '%s rejects reassignment and nested writes',
    (operation) => {
      expect(() =>
        scopeArgs('Appointment', operation, { data: { tenantId: 'other' } }, 'mine'),
      ).toThrow();
      expect(() =>
        scopeArgs(
          'Appointment',
          operation,
          { data: { staff: { connect: { id: 'victim' } } } },
          'mine',
        ),
      ).toThrow();
      expect(scopeArgs('Appointment', operation, { data: { notes: 'safe' } }, 'mine').data).toEqual(
        { notes: 'safe', tenantId: 'mine' },
      );
    },
  );
  it('scopes both arms of upsert', () => {
    expect(
      scopeArgs(
        'Service',
        'upsert',
        { where: { id: 'a' }, create: { name: 'A' }, update: { name: 'B' } },
        'mine',
      ),
    ).toEqual({
      where: { id: 'a', tenantId: 'mine' },
      create: { name: 'A', tenantId: 'mine' },
      update: { name: 'B', tenantId: 'mine' },
    });
  });
  it('scopes createMany and refuses global models and raw queries', () => {
    expect(
      scopeArgs('Service', 'createMany', { data: [{ name: 'A' }, { name: 'B' }] }, 'mine').data,
    ).toEqual([
      { name: 'A', tenantId: 'mine' },
      { name: 'B', tenantId: 'mine' },
    ]);
    expect(() => scopeArgs('User', 'findMany', {}, 'mine')).toThrow();
    expect(() => scopeArgs(undefined, '$queryRaw', {}, 'mine')).toThrow();
  });
});

it('allows flat catalog reads but never catalog writes or cross-tenant plan relations', () => {
  expect(scopeArgs('Plan', 'findMany', {}, 'mine')).toEqual({});
  expect(() =>
    scopeArgs('Plan', 'update', { where: { key: 'FREE' }, data: { limits: {} } }, 'mine'),
  ).toThrow();
  expect(() =>
    scopeArgs('Plan', 'findMany', { include: { subscriptions: true } }, 'mine'),
  ).toThrow();
  expect(() => scopeArgs('Plan', 'findMany', { select: { _count: true } }, 'mine')).toThrow();
});
