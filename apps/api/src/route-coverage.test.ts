import { afterAll, expect, it } from 'vitest';
import { createApp } from './app.js';
import { appRouter } from './router.js';
import { redis } from './config.js';
import { readFileSync } from 'node:fs';
const app = createApp();
afterAll(() => redis.disconnect());
it('has an explicit cross-tenant fixture for every tRPC procedure', () => {
  const source = readFileSync(new URL('./isolation.integration.test.ts', import.meta.url), 'utf8');
  const fixtures = [...source.matchAll(/'([a-zA-Z]+\.[a-zA-Z]+)'\s*:/g)].map((match) => match[1]);
  expect(fixtures.sort()).toEqual(Object.keys(appRouter._def.procedures).sort());
});
it('requires an access classification and validators on every procedure', () => {
  for (const [path, procedure] of Object.entries(appRouter._def.procedures)) {
    const definition = (
      procedure as unknown as {
        _def: { meta?: { access?: string }; inputs: unknown[]; output?: unknown };
      }
    )._def;
    expect(definition.meta?.access, path).toMatch(/^(public|identity|tenant)$/);
    expect(definition.inputs.length, path).toBeGreaterThan(0);
    expect(definition.output, path).toBeDefined();
  }
});
it('enumerates all Express routes so a new route needs an isolation fixture', () => {
  const stack = (
    app.router as unknown as {
      stack: { route?: { path: string; methods: Record<string, boolean> } }[];
    }
  ).stack;
  const paths = stack.flatMap((layer) =>
    layer.route
      ? Object.keys(layer.route.methods)
          .filter((method) => layer.route!.methods[method])
          .map((method) => `${method.toUpperCase()} ${layer.route!.path}`)
      : [],
  );
  expect(paths.sort()).toEqual(
    [
      'GET /exports/appointments.csv',
      'GET /exports/revenue.csv',
      'GET /exports/revenue.pdf',
      'GET /health',
      'GET /invoices/:id/pdf',
      'GET /ready',
      'POST /webhooks/billing',
      'GET /v1/services',
      'GET /v1/availability',
      'GET /v1/appointments',
      'POST /v1/appointments',
      'PATCH /v1/appointments/:id',
      'GET /v1/docs',
      'GET /v1/openapi.json',
      'GET /v1/docs/swagger-ui.css',
      'GET /v1/docs/swagger-ui-bundle.js',
      'GET /v1/docs/init.js',
    ].sort(),
  );
});
