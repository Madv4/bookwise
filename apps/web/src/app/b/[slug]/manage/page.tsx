import { z } from 'zod';
import { ManageBooking } from '@/components/public-booking';
export const metadata = {
  title: 'Manage your booking · BookWise',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};
export default async function ManagePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const parsed = z
    .object({ id: z.string().uuid(), token: z.string().min(32).max(128) })
    .safeParse(await searchParams);
  return (
    <main className="mx-auto max-w-xl px-4 py-10 sm:px-6 sm:py-16">
      {parsed.success ? (
        <ManageBooking slug={slug} {...parsed.data} />
      ) : (
        <section className="bw-card p-6">
          <h1>Booking link unavailable</h1>
          <p className="mt-3 text-sm text-muted">
            This private booking link is incomplete or expired. Use the link from your confirmation
            email.
          </p>
        </section>
      )}
    </main>
  );
}
