import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiCall, ApiError } from './api.js';
afterEach(() => vi.unstubAllGlobals());
it.each([404, 429, 500])(
  'preserves HTTP %i so missing tenants differ from retryable failures',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: { json: { message: 'Request unavailable' } } }), {
            status,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
    );
    await expect(
      apiCall('tenant.public', { slug: 'demo' }, z.object({}), undefined, true),
    ).rejects.toMatchObject({ name: 'ApiError', status });
  },
);
it('does not disguise a connection failure as a missing tenant', async () => {
  const error = new TypeError('Failed to fetch');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(error));
  await expect(
    apiCall('tenant.public', { slug: 'demo' }, z.object({}), undefined, true),
  ).rejects.toBe(error);
  expect(error).not.toBeInstanceOf(ApiError);
});
