import Link from 'next/link';
import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { AppointmentCalendar } from '@/components/appointment-calendar';
export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  return (
    <section>
      {session.user.role === 'ADMIN' && (
        <Link href="/app/setup" className="bw-button mb-6">
          Business setup
        </Link>
      )}
      <AppointmentCalendar token={session.accessToken} role={session.user.role} />
    </section>
  );
}
