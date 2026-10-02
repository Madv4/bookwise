import { expect, it } from 'vitest';
import { invoicePdf } from './pdf.js';
it('produces a complete PDF locally with long business details and a paid receipt', async () => {
  const document = invoicePdf(
    {
      id: '00000000-0000-4000-8000-000000000001',
      appointmentId: '00000000-0000-4000-8000-000000000002',
      number: 'INV-2026-0001',
      subtotalMinor: 10000,
      taxMinor: 1800,
      totalMinor: 11800,
      currency: 'INR',
      status: 'PAID',
      issuedAt: new Date('2026-10-02T01:00Z'),
      paidAt: new Date('2026-10-02T02:00Z'),
      paymentMethod: 'CASH',
      appointment: {
        serviceName: 'Original service name',
        service: { name: 'Renamed service' },
        startsAt: new Date('2026-10-01T09:00Z'),
        guestName: 'Test customer',
        customer: null,
      },
    },
    {
      name: 'BookWise test business',
      address: 'A long address with enough detail to wrap across several lines. '.repeat(8),
      phone: '+91 1234567890',
      timezone: 'Asia/Kolkata',
    },
  );
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => {
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('end', () => resolve(Buffer.concat(chunks)));
    document.on('error', reject);
  });
  document.end();
  const pdf = await completed;
  expect(pdf.subarray(0, 8).toString()).toMatch(/^%PDF-1\./);
  expect(pdf.subarray(-6).toString()).toContain('%%EOF');
  expect(pdf.length).toBeGreaterThan(1000);
});
