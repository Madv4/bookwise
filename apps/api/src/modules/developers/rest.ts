import type { Express } from 'express';
import { z } from 'zod';
import {
  availabilityInputSchema,
  slotSchema,
  restPageInputSchema,
  restAppointmentListSchema,
  restBookingSchema,
  restPatchSchema,
  restServiceSchema,
  restAppointmentSchema,
  pageSchema,
  idSchema,
  NotFoundError,
  ValidationError,
} from '@bookwise/shared';
import { authenticateApiKey } from '../auth/api-key.js';
import { available, createBooking } from '../booking/service.js';
import { cancelBooking, rescheduleBooking, changeStatus } from '../booking/manage.js';
import { registerApiDocs } from './openapi.js';
export const restServicesInput = restPageInputSchema.extend({ id: idSchema.optional() });
export function parseRequest<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError('Invalid request', result.error.flatten());
  return result.data;
}
const appointmentDto = (
  row: Parameters<typeof restAppointmentSchema.parse>[0] & { startsAt: Date; endsAt: Date },
) =>
  restAppointmentSchema.parse({
    ...row,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  });
export function registerPublicApi(app: Express) {
  registerApiDocs(app);
  app.get('/v1/services', async (req, res) => {
    const { db } = await authenticateApiKey(req, res, 'services:read');
    const input = parseRequest(restServicesInput, req.query);
    if (
      input.id &&
      !(await db.service.findFirst({ where: { id: input.id, isActive: true, deletedAt: null } }))
    )
      throw new NotFoundError();
    const rows = await db.service.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        ...(input.id ? { id: input.id } : input.cursor ? { id: { gt: input.cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: input.limit + 1,
    });
    res.json(
      pageSchema(restServiceSchema).parse({
        items: rows.slice(0, input.limit),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
      }),
    );
  });
  app.get('/v1/availability', async (req, res) => {
    const scope = await authenticateApiKey(req, res, 'availability:read');
    const input = parseRequest(availabilityInputSchema, req.query);
    res.json(z.array(slotSchema).parse(await available(scope, input)));
  });
  app.get('/v1/appointments', async (req, res) => {
    const { db } = await authenticateApiKey(req, res, 'appointments:read');
    const input = parseRequest(restAppointmentListSchema, req.query);
    if (input.from && input.to && Date.parse(input.from) > Date.parse(input.to))
      throw new ValidationError('from must precede to');
    if (input.id && !(await db.appointment.findUnique({ where: { id: input.id } })))
      throw new NotFoundError();
    if (input.serviceId && !(await db.service.findUnique({ where: { id: input.serviceId } })))
      throw new NotFoundError();
    if (
      input.staffProfileId &&
      !(await db.staffProfile.findUnique({ where: { id: input.staffProfileId } }))
    )
      throw new NotFoundError();
    const rows = await db.appointment.findMany({
      where: {
        ...(input.id ? { id: input.id } : input.cursor ? { id: { gt: input.cursor } } : {}),
        ...(input.serviceId ? { serviceId: input.serviceId } : {}),
        ...(input.staffProfileId ? { staffProfileId: input.staffProfileId } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.from || input.to
          ? {
              startsAt: {
                ...(input.from ? { gte: new Date(input.from) } : {}),
                ...(input.to ? { lt: new Date(input.to) } : {}),
              },
            }
          : {}),
      },
      orderBy: { id: 'asc' },
      take: input.limit + 1,
    });
    res.json(
      pageSchema(restAppointmentSchema).parse({
        items: rows.slice(0, input.limit).map(appointmentDto),
        nextCursor: rows.length > input.limit ? rows[input.limit - 1]!.id : null,
      }),
    );
  });
  app.post('/v1/appointments', async (req, res) => {
    const scope = await authenticateApiKey(req, res, 'appointments:write');
    const input = parseRequest(restBookingSchema, req.body);
    const idempotencyKey = parseRequest(idSchema, req.get('Idempotency-Key'));
    const result = await createBooking(scope, { ...input, idempotencyKey });
    res.status(201).json(appointmentDto(result.appointment));
  });
  app.patch('/v1/appointments/:id', async (req, res) => {
    const scope = await authenticateApiKey(req, res, 'appointments:write');
    const id = parseRequest(idSchema, req.params.id);
    const input = parseRequest(restPatchSchema, req.body);
    const row =
      input.action === 'cancel'
        ? await cancelBooking(scope, id, input.reason)
        : input.action === 'reschedule'
          ? await rescheduleBooking(scope, id, input.startsAt, input.staffProfileId)
          : await changeStatus(scope, id, input.status);
    res.json(appointmentDto(row));
  });
}
