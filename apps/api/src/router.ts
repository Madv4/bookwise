import { apiKeyRouter, webhookEndpointRouter } from './modules/developers/router.js';
import { billingRouter } from './modules/billing/router.js';
import { router } from './trpc.js';
import { authRouter } from './modules/auth/router.js';
import {
  serviceRouter,
  staffRouter,
  availabilityRouter,
  tenantRouter,
} from './modules/setup/router.js';
import { appointmentRouter } from './modules/booking/router.js';
import { invoiceRouter } from './modules/invoice/router.js';
import { analyticsRouter } from './modules/analytics/router.js';
export const appRouter = router({
  auth: authRouter,
  service: serviceRouter,
  staff: staffRouter,
  availability: availabilityRouter,
  tenant: tenantRouter,
  appointment: appointmentRouter,
  invoice: invoiceRouter,
  analytics: analyticsRouter,
  billing: billingRouter,
  apiKey: apiKeyRouter,
  webhookEndpoint: webhookEndpointRouter,
});
export type AppRouter = typeof appRouter;
