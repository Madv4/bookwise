import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { DevelopersDashboard } from '@/components/developers-dashboard';
export default async function DevelopersPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (session.user.role !== 'ADMIN') redirect('/app');
  return <DevelopersDashboard token={session.accessToken} />;
}
