import { deliverGatewayEvents, expireSubscriptions } from './gateway.js';
import { createHmac, createHash } from 'node:crypto';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import nodemailer from 'nodemailer';
import { pino } from 'pino';
import { rawDb, planAccess } from '@bookwise/db';
import { readEnv, idSchema } from '@bookwise/shared';
import { z } from 'zod';
import { appointmentEmail, calendarFile, escapeHtml, reminderSchedule } from './templates.js';
// Trusted cross-tenant worker: jobs are validated and row lookups are constrained by tenantId.
const env = readEnv(); export const logger = pino({ level: env.LOG_LEVEL, redact: ['token', 'secret', 'payload', 'data'] });
const redisUrl = new URL(env.REDIS_URL);
const connection = { host: redisUrl.hostname, port: Number(redisUrl.port || 6379), username: decodeURIComponent(redisUrl.username), password: decodeURIComponent(redisUrl.password), db: Number(redisUrl.pathname.slice(1) || 0), maxRetriesPerRequest: null };
export const cache = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
cache.on('error', err => logger.error({ message: err.message }, 'Redis error'));
const names = ['notifications', 'reminders', 'webhooks', 'gateway', 'maintenance', 'dead-letter'] as const;
export const queues = Object.fromEntries(names.map(name => [name, new Queue(name, { connection, defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: { age: 604800 }, removeOnFail: false } })])) as Record<typeof names[number], Queue>;
export interface NotificationMessage { to: string; subject: string; text: string; html: string; messageId: string; calendar?: string }
export interface NotificationChannel { send(message: NotificationMessage): Promise<void> }
export class EmailChannel implements NotificationChannel {
  private transport = nodemailer.createTransport({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: false });
  async send(message: NotificationMessage) { await this.transport.sendMail({ from: env.MAIL_FROM, to: message.to, subject: message.subject, text: message.text, html: message.html, messageId: message.messageId, ...(message.calendar ? { attachments: [{ filename: 'appointment.ics', content: message.calendar, contentType: 'text/calendar; charset=utf-8' }] } : {}) }); }
  close() { this.transport.close(); }
}
const email = new EmailChannel();
const baseJob = z.object({ tenantId: idSchema });
const authJob = baseJob.extend({ kind: z.literal('auth'), email: z.string().email(), name: z.string(), type: z.enum(['EMAIL_VERIFY', 'PASSWORD_RESET', 'MAGIC_LINK', 'STAFF_INVITE']), token: z.string().min(32) });
const appointmentJob = baseJob.extend({ kind: z.literal('appointment'), appointmentId: idSchema, type: z.enum(['CONFIRMATION', 'REMINDER_24H', 'REMINDER_2H', 'CANCELLATION', 'RESCHEDULE']) });
const notificationJob = z.discriminatedUnion('kind', [authJob, appointmentJob]);
export async function removeReminders(appointmentId: string) {
  for (const type of ['REMINDER_24H', 'REMINDER_2H']) { const job = await queues.reminders.getJob(`reminder-${appointmentId}-${type}`); if (job && !await job.isActive()) await job.remove(); }
}
async function scheduleReminders(tenantId: string, appointmentId: string, startsAt: Date) {
  await removeReminders(appointmentId);
  for (const item of reminderSchedule(appointmentId, startsAt, new Date())) {
    await rawDb.reminderLog.upsert({ where: { jobId: item.jobId }, create: { tenantId, appointmentId, channel: 'EMAIL', type: item.type, jobId: item.jobId }, update: { status: 'QUEUED', error: null, sentAt: null } });
    await queues.reminders.add(item.type, { tenantId, appointmentId, kind: 'appointment', type: item.type, scheduledStartsAt: startsAt.toISOString() }, { jobId: item.jobId, delay: item.delay });
  }
}
async function notify(job: Job) {
  const data = notificationJob.parse(job.data);
  if (data.kind === 'auth') {
    const token = await rawDb.authToken.findFirst({ where: { tenantId: data.tenantId, tokenHash: createHash('sha256').update(data.token).digest('hex'), usedAt: null, expiresAt: { gt: new Date() } } });
    if (!token) return;
    const url = `${env.WEB_URL}/auth/verify?token=${encodeURIComponent(data.token)}&type=${data.type}`;
    await email.send({ to: data.email, subject: 'Your BookWise account link', text: `Hello ${data.name},\n\nContinue securely: ${url}\n\nThis link expires in one hour.`, html: `<p>Hello ${escapeHtml(data.name)},</p><p><a href="${escapeHtml(url)}">Continue securely</a></p><p>This link expires in one hour.</p>`, messageId: `<${job.id}@bookwise.local>` }); return;
  }
  const appointment = await rawDb.appointment.findFirst({ where: { id: data.appointmentId, tenantId: data.tenantId }, include: { tenant: true, service: true, customer: { include: { user: true } } } });
  if (!appointment) return;
  const jobId = job.id!;
  const existing = await rawDb.reminderLog.findUnique({ where: { jobId } }); if (existing?.status === 'SENT') return;
  const scheduled = z.object({ scheduledStartsAt: z.string().optional() }).parse(job.data).scheduledStartsAt;
  const skipped = data.type.startsWith('REMINDER') && (!['PENDING', 'CONFIRMED'].includes(appointment.status) || +appointment.startsAt <= Date.now() || (scheduled !== undefined && scheduled !== appointment.startsAt.toISOString()));
  await rawDb.reminderLog.upsert({ where: { jobId }, create: { tenantId: data.tenantId, appointmentId: appointment.id, channel: 'EMAIL', type: data.type, jobId, status: skipped ? 'SKIPPED' : 'QUEUED' }, update: { status: skipped ? 'SKIPPED' : 'QUEUED' } });
  if (skipped) return;
  if (data.type === 'CANCELLATION') await removeReminders(appointment.id);
  else if ((data.type === 'CONFIRMATION' || data.type === 'RESCHEDULE') && ['PENDING', 'CONFIRMED'].includes(appointment.status)) await scheduleReminders(data.tenantId, appointment.id, appointment.startsAt);
  const recipient = appointment.customer?.user.email ?? appointment.guestEmail;
  if (!recipient) { await rawDb.reminderLog.update({ where: { jobId }, data: { status: 'SKIPPED' } }); return; }
  const token = createHmac('sha256', env.AUTH_SECRET).update(`manage:${data.tenantId}:${appointment.id}`).digest('base64url');
  const manageUrl = `${env.WEB_URL}/b/${appointment.tenant.slug}/manage?id=${appointment.id}&token=${token}`;
  const content = appointmentEmail({ name: appointment.customer?.user.name ?? appointment.guestName ?? 'there', business: appointment.tenant.name, service: appointment.service.name, startsAt: appointment.startsAt, timezone: appointment.tenant.timezone, type: data.type, manageUrl });
  await email.send({ to: recipient, ...content, messageId: `<${jobId}@bookwise.local>`, ...(data.type !== 'CANCELLATION' ? { calendar: calendarFile({ id: appointment.id, title: appointment.service.name, startsAt: appointment.startsAt, endsAt: appointment.endsAt, description: manageUrl, now: new Date() }) } : {}) });
  await rawDb.$transaction(async tx => {
    await tx.reminderLog.update({ where: { jobId }, data: { status: 'SENT', sentAt: new Date(), error: null } });
    if (appointment.customerMembershipId) await tx.notification.create({ data: { tenantId: data.tenantId, membershipId: appointment.customerMembershipId, title: content.subject, body: content.text } });
  });
}
async function webhooks(job: Job) {
  const data = baseJob.extend({ event: z.string(), appointmentId: idSchema.optional(), deliveryId: idSchema.optional() }).parse(job.data);
  if (!(await planAccess(rawDb, data.tenantId)).limits.webhooks) return;
  if (!data.deliveryId) {
    const endpoints = await rawDb.webhookEndpoint.findMany({ where: { tenantId: data.tenantId, isActive: true, events: { has: data.event } } });
    const appointment = data.appointmentId ? await rawDb.appointment.findFirst({ where: { id: data.appointmentId, tenantId: data.tenantId }, select: { id: true, startsAt: true, endsAt: true, status: true, serviceId: true, staffProfileId: true } }) : null;
    for (const endpoint of endpoints) {
      const delivery = await rawDb.webhookDelivery.create({ data: { tenantId: data.tenantId, endpointId: endpoint.id, event: data.event, payload: JSON.parse(JSON.stringify({ id: job.id, event: data.event, appointment })) as { event: string } } });
      await queues.webhooks.add('delivery', { tenantId: data.tenantId, event: data.event, deliveryId: delivery.id }, { jobId: `delivery-${delivery.id}`, attempts: 8 });
    } return;
  }
  const delivery = await rawDb.webhookDelivery.findFirst({ where: { id: data.deliveryId, tenantId: data.tenantId }, include: { endpoint: true } });
  if (!delivery || delivery.status === 'SENT' || !delivery.endpoint.isActive) return;
  const url = new URL(delivery.endpoint.url);
  // Explicit local receiver allow-list prevents tenant-configured URLs from probing internal services.
  if (!['http://localhost:4010', 'http://127.0.0.1:4010'].includes(url.origin) || url.username || url.password) throw new Error('Webhook destination must be the configured local receiver on port 4010');
  const body = JSON.stringify(delivery.payload); const timestamp = String(Math.floor(Date.now() / 1000)); const signature = createHmac('sha256', delivery.endpoint.secret).update(`${timestamp}.${body}`).digest('hex');
  await rawDb.webhookDelivery.update({ where: { id: delivery.id }, data: { attempts: { increment: 1 } } });
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-BookWise-Timestamp': timestamp, 'X-BookWise-Signature': `sha256=${signature}` }, body, redirect: 'error', signal: AbortSignal.timeout(10000) });
  await rawDb.webhookDelivery.update({ where: { id: delivery.id }, data: { lastResponseCode: response.status, status: response.ok ? 'SENT' : 'FAILED', nextRetryAt: response.ok ? null : new Date(Date.now() + 1000 * 2 ** job.attemptsMade) } });
  await response.body?.cancel(); if (!response.ok) throw new Error(`Webhook HTTP ${response.status}`);
}
async function maintenance(job: Job) {
  const data = z.object({ kind: z.enum(['invalidate', 'remove-reminders', 'expire']), tenantId: idSchema.optional(), appointmentId: idSchema.optional() }).parse(job.data);
  if (data.kind === 'remove-reminders' && data.appointmentId) await removeReminders(data.appointmentId);
  if (data.kind === 'invalidate' && data.tenantId) { await cache.incr(`availability-version:${data.tenantId}`); await cache.incr(`analytics-version:${data.tenantId}`); }
  if (data.kind === 'expire') await expireSubscriptions(env.SUBSCRIPTION_GRACE_HOURS);
}
export const workers = [new Worker('gateway', job => deliverGatewayEvents(job.data, { apiUrl: env.API_URL, secret: env.GATEWAY_SECRET, duplicate: env.GATEWAY_DUPLICATE_EVENTS, reverse: env.GATEWAY_REVERSE_EVENTS }), { connection, concurrency: 5 }),new Worker('notifications', notify, { connection, concurrency: 5 }), new Worker('reminders', notify, { connection, concurrency: 5 }), new Worker('webhooks', webhooks, { connection, concurrency: 5 }), new Worker('maintenance', maintenance, { connection })];
for (const worker of workers) {
  worker.on('error', error => logger.error({ message: error.message }, 'Worker error'));
  worker.on('failed', (job, error) => { void (async () => {
    if (!job) return;
    await rawDb.reminderLog.updateMany({ where: { jobId: job.id! }, data: { status: 'FAILED', error: error.message.slice(0, 1000) } });
    if (job.attemptsMade >= (job.opts.attempts ?? 5)) { const parsed = baseJob.safeParse(job.data); await queues['dead-letter'].add('failed', { queue: worker.name, jobId: job.id, tenantId: parsed.success ? parsed.data.tenantId : null, error: error.message.slice(0, 1000) }, { jobId: `dead-${worker.name}-${job.id}` }); }
  })().catch(err => logger.error({ message: String(err) }, 'Failure recording failed')); });
}
let dispatching = false;
export async function dispatchOutbox() {
  if (dispatching) return; dispatching = true;
  try { const rows = await rawDb.outbox.findMany({ where: { publishedAt: null, availableAt: { lte: new Date() } }, take: 100, orderBy: { createdAt: 'asc' } });
    for (const row of rows) { const queue = z.enum(names).parse(row.queue); const payload = z.record(z.unknown()).parse(row.payload);
      await queues[queue].add('outbox', { ...payload, tenantId: row.tenantId }, { jobId: row.jobId, ...(payload.kind === 'auth' ? { removeOnComplete: true } : {}) });
      await rawDb.outbox.update({ where: { id: row.id }, data: { publishedAt: new Date(), ...(payload.kind === 'auth' ? { payload: {} } : {}) } });
    }
  } finally { dispatching = false; }
}
export async function startSchedules() { await queues.maintenance.upsertJobScheduler('hourly-expiry', { every: 3600000 }, { name: 'expire', data: { kind: 'expire' } }); }
export async function closeRuntime() { await Promise.all(workers.map(worker => worker.close())); await Promise.all(Object.values(queues).map(queue => queue.close())); email.close(); await cache.quit(); await rawDb.$disconnect(); }
