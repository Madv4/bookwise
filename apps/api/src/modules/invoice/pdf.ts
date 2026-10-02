import PDFDocument from 'pdfkit';
import { DateTime } from 'luxon';
import { invoiceSchema } from '@bookwise/shared';
import type { z } from 'zod';

type Invoice = z.infer<typeof invoiceSchema> & {
  appointment: {
    serviceName: string;
    startsAt: Date;
    guestName: string | null;
    service: { name: string };
    customer: { user: { name: string } } | null;
  };
};
type Business = { name: string; address: string | null; phone: string | null; timezone: string };
// PDFKit's bundled fonts keep PDF creation entirely local. Values use currency codes
// because the built-in Latin font does not contain the rupee symbol.
export function invoicePdf(invoice: Invoice, business: Business) {
  const document = new PDFDocument({
    size: 'A4',
    margin: 48,
    info: { Title: invoice.number, Author: business.name },
  });
  const amount = (minor: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: invoice.currency,
      currencyDisplay: 'code',
    }).format(minor / 100);
  const date = (value: Date) =>
    DateTime.fromJSDate(value).setZone(business.timezone).toFormat('dd LLL yyyy, HH:mm');
  document.fontSize(24).text(business.name, { width: 495 });
  document
    .fontSize(10)
    .text(business.address ?? '')
    .text(business.phone ?? '')
    .moveDown(2);
  document.fontSize(20).text('INVOICE').fontSize(12).text(invoice.number).moveDown();
  document
    .text(`Status: ${invoice.status}`)
    .text(`Issued: ${date(invoice.issuedAt)} (${business.timezone})`)
    .moveDown();
  document.text(
    `Customer: ${invoice.appointment.customer?.user.name ?? invoice.appointment.guestName ?? 'Customer'}`,
  );
  document.text(`Appointment: ${date(invoice.appointment.startsAt)}`).moveDown(2);
  document
    .fontSize(12)
    .text(invoice.appointment.serviceName || invoice.appointment.service.name)
    .text(`Service charge: ${amount(invoice.subtotalMinor)}`)
    .moveDown();
  document
    .text(`Tax: ${amount(invoice.taxMinor)}`)
    .fontSize(16)
    .text(`Total: ${amount(invoice.totalMinor)}`)
    .moveDown();
  if (invoice.paidAt)
    document
      .fontSize(11)
      .text(`Payment recorded: ${date(invoice.paidAt)}`)
      .text(`Method: ${invoice.paymentMethod ?? ''}`);
  document
    .moveDown(2)
    .fontSize(9)
    .text(
      'Payments are recorded manually by the business. BookWise does not collect this payment online.',
    );
  return document;
}
