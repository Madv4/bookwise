import { z } from 'zod';
import { notFound } from 'next/navigation';
import { PublicBooking, CustomerAccess } from '@/components/public-booking';
import { apiCall, ApiError } from '@/lib/api';
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return {
    title: `Book an appointment · ${slug} · BookWise`,
    description: 'Choose a service, professional and convenient time for your next appointment.',
  };
}
export default async function BookingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const schema = z.object({
    id: z.string().uuid(),
    name: z.string(),
    timezone: z.string(),
    currency: z.string(),
    address: z.string().nullable(),
  });
  let business: z.infer<typeof schema>;
  try {
    business = await apiCall('tenant.public', { slug }, schema, undefined, true);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
  return (
    <main className="public-booking-frame mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:py-16">
      <PublicBooking slug={slug} business={business} />
      <CustomerAccess slug={slug} />
    </main>
  );
}
