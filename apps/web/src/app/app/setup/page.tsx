import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { SetupWorkspace } from '@/components/setup-workspace';
export default async function SetupPage() {
  const session = await auth();
  if (!session?.user || session.user.role !== 'ADMIN') redirect('/app');
  return <SetupWorkspace token={session.accessToken} />;
}
