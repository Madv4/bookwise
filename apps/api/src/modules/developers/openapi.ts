import { createRequire } from 'node:module';
import type { Express } from 'express';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
  restPageInputSchema,
  restAppointmentListSchema,
  restBookingSchema,
  restPatchSchema,
  restServiceSchema,
  restAppointmentSchema,
  availabilityInputSchema,
  slotSchema,
  pageSchema,
  idSchema,
} from '@bookwise/shared';
const require = createRequire(import.meta.url);
const schema = (value: z.ZodTypeAny) =>
  zodToJsonSchema(value, { target: 'openApi3', $refStrategy: 'none' });
const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().nullable(),
    requestId: z.string(),
  }),
});
const rateHeaders = Object.fromEntries(
  ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'].map((name) => [
    name,
    {
      schema: { type: 'integer' },
      description: name.endsWith('Reset')
        ? 'Window reset, Unix seconds'
        : 'Per-key sliding-window quota',
    },
  ]),
);
function operation(
  summary: string,
  scope: string,
  response: z.ZodTypeAny,
  query?: z.ZodTypeAny,
  body?: z.ZodTypeAny,
  pathId = false,
) {
  const json = query
    ? (schema(query) as { properties?: Record<string, unknown>; required?: string[] })
    : null;
  const parameters = Object.entries(json?.properties ?? {}).map(([name, value]) => ({
    name,
    in: 'query',
    required: json?.required?.includes(name) ?? false,
    schema: value,
  }));
  if (pathId) parameters.push({ name: 'id', in: 'path', required: true, schema: schema(idSchema) });
  if (body === restBookingSchema)
    parameters.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      schema: schema(idSchema),
    });
  const errors = Object.fromEntries(
    [400, 401, 403, 404, 409, 429, 500].map((code) => [
      code,
      {
        description: code === 429 ? 'Per-plan quota exceeded' : 'Request rejected',
        headers:
          code === 429
            ? {
                ...rateHeaders,
                'Retry-After': { schema: { type: 'integer' }, description: 'Seconds until retry' },
              }
            : {},
        content: { 'application/json': { schema: schema(errorSchema) } },
      },
    ]),
  );
  return {
    summary,
    description: `Requires ${scope}. PRO only. All data is tenant-scoped.`,
    security: [{ ApiKey: [] }],
    'x-required-scope': scope,
    parameters,
    ...(body
      ? {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: schema(body) } },
          },
        }
      : {}),
    responses: {
      [body === restBookingSchema ? '201' : '200']: {
        description: 'Success',
        headers: rateHeaders,
        content: { 'application/json': { schema: schema(response) } },
      },
      ...errors,
    },
  };
}
export function openApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'BookWise API',
      version: '1.0.0',
      description:
        'Local tenant API. Create scoped keys in the Developers dashboard. POST bookings require a UUID Idempotency-Key; reuse it only for identical booking details. PATCH uses one action (reschedule, cancel or status). Lists use ascending UUID cursors; date filters are UTC instants with an exclusive to boundary.',
    },
    servers: [{ url: '/v1' }],
    components: {
      securitySchemes: { ApiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'bw_…' } },
    },
    paths: {
      '/services': {
        get: operation(
          'List active services',
          'services:read',
          pageSchema(restServiceSchema),
          restPageInputSchema.extend({ id: idSchema.optional() }),
        ),
      },
      '/availability': {
        get: operation(
          'Find slots (at most 31 tenant-local dates)',
          'availability:read',
          z.array(slotSchema),
          availabilityInputSchema,
        ),
      },
      '/appointments': {
        get: operation(
          'List or find appointments',
          'appointments:read',
          pageSchema(restAppointmentSchema),
          restAppointmentListSchema,
        ),
        post: operation(
          'Book an appointment',
          'appointments:write',
          restAppointmentSchema,
          undefined,
          restBookingSchema,
        ),
      },
      '/appointments/{id}': {
        patch: operation(
          'Manage an appointment',
          'appointments:write',
          restAppointmentSchema,
          undefined,
          restPatchSchema,
          true,
        ),
      },
    },
  };
}
export function registerApiDocs(app: Express) {
  app.get('/v1/openapi.json', (_req, res) => res.json(openApiSpec()));
  app.get('/v1/docs', (_req, res) =>
    res
      .type('html')
      .send(
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BookWise API</title><link rel="stylesheet" href="/v1/docs/swagger-ui.css"></head><body><div id="swagger-ui"></div><script src="/v1/docs/swagger-ui-bundle.js"></script><script src="/v1/docs/init.js"></script></body></html>',
      ),
  );
  app.get('/v1/docs/swagger-ui.css', (_req, res) =>
    res.sendFile(require.resolve('swagger-ui-dist/swagger-ui.css'), { dotfiles: 'allow' }),
  );
  app.get('/v1/docs/swagger-ui-bundle.js', (_req, res) =>
    res.sendFile(require.resolve('swagger-ui-dist/swagger-ui-bundle.js'), { dotfiles: 'allow' }),
  );
  app.get('/v1/docs/init.js', (_req, res) =>
    res
      .type('application/javascript')
      .send(
        'window.ui = SwaggerUIBundle({url:"/v1/openapi.json",dom_id:"#swagger-ui",validatorUrl:null,persistAuthorization:false,displayRequestDuration:true});',
      ),
  );
}
