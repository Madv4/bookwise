import { writableStaffIds } from '@bookwise/db';
import { z } from 'zod';
import {
  idSchema,
  paginationSchema,
  serviceInputSchema,
  serviceSchema,
  staffSchema,
  staffUpdateSchema,
  scheduleInputSchema,
  scheduleSchema,
  timeOffInputSchema,
  timeOffSchema,
  settingsInputSchema,
  settingsSchema,
  pageSchema,
  assignmentSchema,
} from '@bookwise/shared';
import { router, adminProcedure, tenantProcedure, publicProcedure } from '../../trpc.js';
import { publicScope } from '../auth/public-tenant.js';
import {
  saveService,
  archiveService,
  saveStaff,
  deactivateStaff,
  assignService,
  saveSchedule,
  addTimeOff,
  removeTimeOff,
  saveSettings,
} from './service.js';
import {
  listServices,
  getService,
  listStaff,
  getSchedule,
  listTimeOff,
  getSettings,
  listAudit,
} from './queries.js';
import { bookingAvailabilityProcedures } from '../booking/router.js';
import { notificationProcedures } from '../notifications/router.js';
const idInput = z.object({ id: idSchema }).strict();
const ok = z.object({ ok: z.literal(true) });
export const serviceRouter = router({
  publicList: publicProcedure
    .input(paginationSchema.extend({ slug: z.string().min(3).max(60) }))
    .output(pageSchema(serviceSchema))
    .query(async ({ input }) => {
      const scope = await publicScope(input.slug);
      const rows = await scope.db.service.findMany({
        where: {
          isActive: true,
          deletedAt: null,
          staff: {
            some: { staff: { isBookable: true, deletedAt: null, membership: { isActive: true } } },
          },
        },
        orderBy: { id: 'asc' },
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });
      const items = rows.slice(0, input.limit);
      return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
    }),
  list: adminProcedure
    .input(paginationSchema)
    .output(pageSchema(serviceSchema))
    .query(({ ctx, input }) => listServices(ctx, input)),
  get: adminProcedure
    .input(idInput)
    .output(serviceSchema)
    .query(({ ctx, input }) => getService(ctx, input.id)),
  create: adminProcedure
    .input(serviceInputSchema)
    .output(serviceSchema)
    .mutation(({ ctx, input }) => saveService(ctx, input)),
  update: adminProcedure
    .input(serviceInputSchema.extend({ id: idSchema }))
    .output(serviceSchema)
    .mutation(({ ctx, input }) => {
      const { id, ...data } = input;
      return saveService(ctx, data, id);
    }),
  archive: adminProcedure
    .input(idInput)
    .output(ok)
    .mutation(({ ctx, input }) => archiveService(ctx, input.id)),
});
export const staffRouter = router({
  publicList: publicProcedure
    .input(paginationSchema.extend({ slug: z.string().min(3).max(60), serviceId: idSchema }))
    .output(
      pageSchema(
        z.object({
          id: idSchema,
          displayName: z.string(),
          bio: z.string().nullable(),
          color: z.string(),
        }),
      ),
    )
    .query(async ({ input }) => {
      const scope = await publicScope(input.slug);
      const writable = await writableStaffIds(scope.db, scope.tenantId);
      const rows = await scope.db.staffProfile.findMany({
        where: {
          deletedAt: null,
          isBookable: true,
          ...(writable ? { id: { in: writable } } : {}),
          membership: { isActive: true },
          services: {
            some: { serviceId: input.serviceId, service: { isActive: true, deletedAt: null } },
          },
        },
        orderBy: { id: 'asc' },
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });
      const items = rows.slice(0, input.limit);
      return { items, nextCursor: rows.length > input.limit ? items.at(-1)!.id : null };
    }),
  list: adminProcedure
    .input(paginationSchema)
    .output(pageSchema(staffSchema))
    .query(({ ctx, input }) => listStaff(ctx, input)),
  update: adminProcedure
    .input(staffUpdateSchema)
    .output(staffSchema)
    .mutation(({ ctx, input }) => saveStaff(ctx, input)),
  deactivate: adminProcedure
    .input(idInput)
    .output(ok)
    .mutation(({ ctx, input }) => deactivateStaff(ctx, input.id)),
  assignService: adminProcedure
    .input(assignmentSchema)
    .output(ok)
    .mutation(({ ctx, input }) => assignService(ctx, input)),
});
export const availabilityRouter = router({
  ...bookingAvailabilityProcedures,
  schedule: tenantProcedure
    .input(z.object({ staffProfileId: idSchema }).strict())
    .output(scheduleSchema)
    .query(({ ctx, input }) => getSchedule(ctx, input.staffProfileId)),
  saveSchedule: tenantProcedure
    .input(scheduleInputSchema)
    .output(ok)
    .mutation(({ ctx, input }) => saveSchedule(ctx, input)),
  timeOff: tenantProcedure
    .input(paginationSchema)
    .output(pageSchema(timeOffSchema))
    .query(({ ctx, input }) => listTimeOff(ctx, input)),
  addTimeOff: tenantProcedure
    .input(timeOffInputSchema)
    .output(timeOffSchema)
    .mutation(({ ctx, input }) => addTimeOff(ctx, input)),
  removeTimeOff: tenantProcedure
    .input(idInput)
    .output(ok)
    .mutation(({ ctx, input }) => removeTimeOff(ctx, input.id)),
});
export const tenantRouter = router({
  ...notificationProcedures,
  public: publicProcedure
    .input(z.object({ slug: z.string().min(3).max(60) }).strict())
    .output(
      z.object({
        id: idSchema,
        name: z.string(),
        slug: z.string(),
        timezone: z.string(),
        currency: z.string(),
        address: z.string().nullable(),
        phone: z.string().nullable(),
        logoUrl: z.string().nullable(),
      }),
    )
    .query(async ({ input }) => {
      const scope = await publicScope(input.slug);
      return scope.db.tenant.findUniqueOrThrow({ where: { id: scope.tenantId } });
    }),
  settings: adminProcedure
    .input(z.object({}).strict())
    .output(settingsSchema)
    .query(({ ctx }) => getSettings(ctx)),
  updateSettings: adminProcedure
    .input(settingsInputSchema)
    .output(settingsSchema)
    .mutation(({ ctx, input }) => saveSettings(ctx, input)),
  audit: adminProcedure
    .input(paginationSchema)
    .output(
      pageSchema(
        z.object({
          id: idSchema,
          tenantId: idSchema,
          action: z.string(),
          entityType: z.string(),
          entityId: z.string(),
          createdAt: z.date(),
          actorMembershipId: idSchema.nullable(),
        }),
      ),
    )
    .query(({ ctx, input }) => listAudit(ctx, input)),
});
