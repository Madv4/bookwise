import { registerPublicApi } from './modules/developers/rest.js';
import { registerBillingWebhook } from './modules/billing/webhook.js';
import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { pinoHttp } from 'pino-http';
import { publicError, ValidationError, AppError } from '@bookwise/shared';
import { z } from 'zod';
import { rawDb } from '@bookwise/db';
import { env, logger, redis } from './config.js';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import { appRouter } from './router.js';
import { createContext } from './trpc.js';
import { registerInvoiceDownload } from './modules/invoice/download.js';
import { registerReportExports } from './modules/analytics/exports.js';

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    pinoHttp({
      logger,
      serializers: {
        req: (req: { id?: unknown; method?: unknown; url?: string }) => ({
          id: req.id,
          method: req.method,
          path: req.url?.split('?')[0],
        }),
      },
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-ID', id);
        return id;
      },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: env.WEB_URL,
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
      exposedHeaders: [
        'X-RateLimit-Limit',
        'X-RateLimit-Remaining',
        'X-RateLimit-Reset',
        'Retry-After',
        'X-Request-ID',
      ],
    }),
  );
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    // Infrastructure readiness probes no tenant records; raw access is limited to SELECT 1.
    const checks = await Promise.allSettled([rawDb.$queryRaw`SELECT 1`, redis.ping()]);
    const ready = checks.every((check) => check.status === 'fulfilled');
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
  });
  registerBillingWebhook(app);
  app.use(express.json({ limit: '256kb' }));
  registerInvoiceDownload(app);
  registerReportExports(app);
  registerPublicApi(app);
  app.use('/trpc', createExpressMiddleware({ router: appRouter, createContext }));
  app.use((_req, res) =>
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        details: null,
        requestId: res.getHeader('X-Request-ID'),
      },
    }),
  );
  const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const parserError = z
      .object({ type: z.enum(['entity.parse.failed', 'entity.too.large']) })
      .safeParse(error);
    const safeError = parserError.success
      ? parserError.data.type === 'entity.parse.failed'
        ? new ValidationError('Invalid JSON body')
        : new AppError('PAYLOAD_TOO_LARGE', 413, 'Request body is too large')
      : error;
    // Parser messages can embed submitted passwords/tokens; log the sanitized error only.
    req.log.error({ err: safeError }, 'Request failed');
    const result = publicError(safeError, String(req.id));
    res.status(result.status).json(result.body);
  };
  app.use(errorHandler);
  return app;
}
