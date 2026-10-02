import { afterAll, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ForbiddenError } from '@bookwise/shared';
vi.mock('./rate-limit.js', () => ({ rateLimit: vi.fn().mockResolvedValue(undefined) }));
import { router, publicProcedure, type Context } from './trpc.js';
import { redis } from './config.js';
const testRouter = router({
  input: publicProcedure
    .input(z.object({ name: z.string() }))
    .output(z.string())
    .query(({ input }) => input.name),
  denied: publicProcedure
    .input(z.object({}))
    .output(z.string())
    .query(() => {
      throw new ForbiddenError();
    }),
  internal: publicProcedure
    .input(z.object({}))
    .output(z.string())
    .query(() => {
      throw new Error('database password must not leak');
    }),
});
const caller = testRouter.createCaller({
  identity: null,
  ip: 'unit-test',
  requestId: 'test',
  res: {},
} as Context);
afterAll(() => redis.disconnect());
it('preserves tRPC input validation status', async () => {
  await expect(caller.input({ name: 42 } as unknown as { name: string })).rejects.toMatchObject({
    code: 'BAD_REQUEST',
  });
});
it('maps domain permission errors', async () => {
  await expect(caller.denied({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
it('sanitizes unknown exceptions', async () => {
  await expect(caller.internal({})).rejects.toMatchObject({
    code: 'INTERNAL_SERVER_ERROR',
    message: 'Something went wrong',
  });
});
