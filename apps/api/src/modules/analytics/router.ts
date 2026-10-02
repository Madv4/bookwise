import { reportFilterSchema, analyticsReportSchema } from '@bookwise/shared';
import { adminProcedure, router } from '../../trpc.js';
import { analyticsReport } from './service.js';
export const analyticsRouter = router({
  report: adminProcedure
    .input(reportFilterSchema)
    .output(analyticsReportSchema)
    .query(({ ctx, input }) => analyticsReport(ctx.db, ctx.actor, input)),
});
