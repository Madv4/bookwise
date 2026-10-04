import { symbols } from 'pino';
import request from 'supertest';
import { afterAll, expect, it, vi } from 'vitest';
import { rawDb } from '@bookwise/db';
import { createApp } from './app.js';
import { redis, logger } from './config.js';
const app = createApp();
it('requires authentication for invoice PDFs before accessing infrastructure', async () => {
  const response = await request(app).get('/invoices/00000000-0000-4000-8000-000000000001/pdf');
  expect(response.status).toBe(401);
  expect(response.body.error.code).toBe('UNAUTHORIZED');
});
afterAll(async () => {
  redis.disconnect();
  await rawDb.$disconnect();
});
it('serves liveness without database access and adds security and request headers', async () => {
  const response = await request(app).get('/health');
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ status: 'ok' });
  expect(response.headers['x-request-id']).toMatch(/^[\da-f-]{36}$/);
  expect(response.headers['x-content-type-options']).toBe('nosniff');
});
it('returns the documented error shape for unknown routes', async () => {
  const response = await request(app).get('/unknown');
  expect(response.status).toBe(404);
  expect(response.body.error).toMatchObject({
    code: 'NOT_FOUND',
    message: 'Route not found',
    details: null,
  });
  expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
});
it('rejects malformed JSON as client input without exposing the parser error', async () => {
  const response = await request(app)
    .post('/trpc/auth.login')
    .set('Content-Type', 'application/json')
    .send('{broken');
  expect(response.status).toBe(400);
  expect(response.body.error.code).toBe('VALIDATION_ERROR');
  expect(JSON.stringify(response.body)).not.toContain('SyntaxError');
});

it('does not log submitted secrets embedded in JSON parser failures', async () => {
  const stream = (logger as unknown as Record<symbol, { write: (value: string) => void }>)[
    symbols.streamSym
  ]!;
  const logged = vi.spyOn(stream, 'write');
  try {
    await request(app)
      .post('/trpc/auth.login')
      .set('Content-Type', 'application/json')
      .send('{"password":"never-log-this-secret",broken');
    expect(logged).toHaveBeenCalled();
    const errors = logged.mock.calls.flat().join(' ');
    expect(errors).not.toContain('never-log-this-secret');
  } finally {
    logged.mockRestore();
  }
});
