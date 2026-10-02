import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { BillingDashboard } from '@/components/billing-dashboard';
export default async function BillingPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (session.user.role !== 'ADMIN') redirect('/app');
  return <BillingDashboard token={session.accessToken} />;
}
