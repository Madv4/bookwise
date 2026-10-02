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
        <Link
          href="/app/setup"
          className="mb-8 inline-block rounded border border-teal-600 px-5 py-3 text-teal-600"
        >
          Business setup
        </Link>
      )}
      <AppointmentCalendar token={session.accessToken} role={session.user.role} />
    </section>
  );
}
