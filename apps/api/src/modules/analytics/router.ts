import { planAccess } from '@bookwise/db';
import { reportFilterSchema, analyticsReportSchema } from '@bookwise/shared';
import { adminProcedure, router } from '../../trpc.js';
import { analyticsReport } from './service.js';
export const analyticsRouter = router({
  report: adminProcedure
    .input(reportFilterSchema)
    .output(analyticsReportSchema)
    .query(async ({ ctx, input }) => {
      const report = await analyticsReport(ctx.db, ctx.actor, input);
      const { limits } = await planAccess(ctx.db, ctx.actor.tenantId);
      if (limits.advancedAnalytics) return { ...report, advancedEnabled: true };
      const basic = (period: typeof report.current) => ({
        ...period,
        heatmap: [],
        topServices: [],
        utilization: [],
      });
      return {
        ...report,
        current: basic(report.current),
        previous: basic(report.previous),
        advancedEnabled: false,
      };
    }),
});
