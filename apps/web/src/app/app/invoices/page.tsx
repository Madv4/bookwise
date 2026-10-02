import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { Invoices } from '@/components/invoices';
export default async function InvoicePage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  return <Invoices token={session.accessToken} role={session.user.role} />;
}
