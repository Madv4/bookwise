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
export const appRouter = router({
  auth: authRouter,
  service: serviceRouter,
  staff: staffRouter,
  availability: availabilityRouter,
  tenant: tenantRouter,
  appointment: appointmentRouter,
  invoice: invoiceRouter,
});
export type AppRouter = typeof appRouter;
