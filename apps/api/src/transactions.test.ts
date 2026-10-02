import { afterEach, expect, it, vi } from 'vitest';
import { Prisma } from '@bookwise/db';
import { ConflictError, PlanLimitError } from '@bookwise/shared';
import { retryTransaction } from './transactions.js';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('Transaction contention', {
    code,
    clientVersion: '6.8.2',
  });
afterEach(() => vi.useRealTimers());
it.each(['P2028', 'P2034'])(
  'retries %s at most three times then reports SLOT_TAKEN',
  async (code) => {
    vi.useFakeTimers();
    const run = vi.fn().mockRejectedValue(prismaError(code));
    const result = expect(retryTransaction(run)).rejects.toMatchObject({
      code: 'SLOT_TAKEN',
      httpStatus: 409,
    });
    await vi.runAllTimersAsync();
    await result;
    expect(run).toHaveBeenCalledTimes(4);
  },
);
it('restarts the whole transaction after a serialization failure', async () => {
  vi.useFakeTimers();
  const run = vi.fn().mockRejectedValueOnce(prismaError('P2034')).mockResolvedValue('committed');
  const result = retryTransaction(run);
  await vi.runAllTimersAsync();
  expect(await result).toBe('committed');
  expect(run).toHaveBeenCalledTimes(2);
});
it.each([
  Object.assign(new Error('Exclusion violated'), { code: '23P01' }),
  new Error('PostgresError: constraint appointment_no_overlap'),
])('maps exclusion errors immediately without retrying', async (error) => {
  const run = vi.fn().mockRejectedValue(error);
  await expect(retryTransaction(run)).rejects.toMatchObject({ code: 'SLOT_TAKEN' });
  expect(run).toHaveBeenCalledTimes(1);
});
it('returns a payment-domain conflict when retries are exhausted', async () => {
  vi.useFakeTimers();
  const result = expect(
    retryTransaction(
      () => Promise.reject(prismaError('P2028')),
      () => new ConflictError('INVOICE_STATE'),
    ),
  ).rejects.toMatchObject({ code: 'INVOICE_STATE' });
  await vi.runAllTimersAsync();
  await result;
});
it.each([new PlanLimitError(), prismaError('P2002'), new Error('unexpected failure')])(
  'does not retry or disguise unrelated errors',
  async (error) => {
    const run = vi.fn().mockRejectedValue(error);
    await expect(retryTransaction(run)).rejects.toBe(error);
    expect(run).toHaveBeenCalledTimes(1);
  },
);
