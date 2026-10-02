import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { MockCheckout } from '@/components/mock-checkout';
export default async function CheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (session.user.role !== 'ADMIN') redirect('/app');
  return (
    <MockCheckout
      id={(await params).id}
      checkoutToken={(await searchParams).token ?? ''}
      token={session.accessToken}
    />
  );
}
