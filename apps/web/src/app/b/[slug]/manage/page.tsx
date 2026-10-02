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
    <main className="mx-auto max-w-xl px-6 py-16">
      {parsed.success ? (
        <ManageBooking slug={slug} {...parsed.data} />
      ) : (
        <p>This booking link is invalid.</p>
      )}
    </main>
  );
}
