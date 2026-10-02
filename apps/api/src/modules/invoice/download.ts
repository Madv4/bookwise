import type { Express } from 'express';
import { getTenantDb } from '@bookwise/db';
import { idSchema, NotFoundError, UnauthorizedError, ValidationError } from '@bookwise/shared';
import { authenticateBearer } from '../../trpc.js';
import { rateLimit } from '../../rate-limit.js';
import { getInvoice } from './service.js';
import { invoicePdf } from './pdf.js';

export function registerInvoiceDownload(app: Express) {
  app.get('/invoices/:id/pdf', async (req, res, next) => {
    try {
      const identity = await authenticateBearer(req.headers.authorization);
      if (!identity) throw new UnauthorizedError();
      await rateLimit(`download:${identity.actor.id}`, 30);
      const id = idSchema.safeParse(req.params.id);
      if (!id.success) throw new ValidationError('Invalid invoice ID');
      const db = getTenantDb(identity.actor.tenantId);
      const invoice = await getInvoice(db, identity.actor, id.data);
      const business = await db.tenant.findUnique({ where: { id: identity.actor.tenantId } });
      if (!business) throw new NotFoundError();
      const document = invoicePdf(invoice, business);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="invoice-${invoice.id}.pdf"`);
      document.on('error', next);
      res.on('close', () => {
        document.unpipe(res);
        document.resume();
      });
      document.pipe(res);
      document.end();
    } catch (error) {
      next(error);
    }
  });
}
