import { z } from 'zod';
const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z
      .string()
      .url()
      .default(
        'postgresql://bookwise:bookwise@localhost:5432/bookwise?schema=public&connection_limit=20&pool_timeout=20',
      ),
    REDIS_URL: z.string().url().default('redis://localhost:6379'),
    AUTH_SECRET: z
      .string()
      .min(32)
      .default('bookwise-local-development-signing-key-change-before-production'),
    GATEWAY_SECRET: z
      .string()
      .min(32)
      .default('bookwise-local-gateway-signing-key-change-before-production'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WORKER_PORT: z.coerce.number().int().min(1).max(65535).default(4001),
    WEB_URL: z.string().url().default('http://localhost:3000'),
    API_URL: z.string().url().default('http://localhost:4000'),
    SMTP_HOST: z.string().min(1).default('localhost'),
    SMTP_PORT: z.coerce.number().int().positive().default(1025),
    MAIL_FROM: z.string().min(1).default('BookWise <hello@bookwise.local>'),
    LOG_LEVEL: z
      .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
      .default('info'),
    WEBHOOK_ALLOWED_ORIGINS: z.string().default('http://localhost:4010,http://127.0.0.1:4010'),
    UPLOAD_DIR: z.string().min(1).default('./uploads'),
    GATEWAY_DUPLICATE_EVENTS: flag,
    GATEWAY_REVERSE_EVENTS: flag,
    SUBSCRIPTION_GRACE_HOURS: z.coerce.number().int().nonnegative().default(72),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      for (const key of ['AUTH_SECRET', 'GATEWAY_SECRET'] as const) {
        if (env[key].startsWith('bookwise-local-'))
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'Replace the local development signing key in production',
          });
      }
    }
  });
export function readEnv(source: Record<string, string | undefined> = process.env) {
  return envSchema.parse(source);
}
