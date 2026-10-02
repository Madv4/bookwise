import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { TenantSwitcher } from '@/components/tenant-switcher';
import { Notifications } from '@/components/notifications';
import { z } from 'zod';
import { idSchema, roleSchema } from '@bookwise/shared';
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = z
    .object({
      accessToken: z.string().min(1),
      user: z.object({ id: idSchema, tenantId: idSchema, role: roleSchema }),
    })
    .safeParse(await auth());
  if (!session.success) redirect('/login');
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b px-8 py-5">
        <Link href="/app" className="text-xl font-bold text-teal-600">
          BookWise
        </Link>
        <TenantSwitcher token={session.data.accessToken} tenantId={session.data.user.tenantId} />
        <Notifications token={session.data.accessToken} />
        <nav aria-label="Dashboard">
          {session.data.user.role === 'ADMIN' && (
            <Link className="mr-4 underline" href="/app/developers">
              Developers
            </Link>
          )}
          {session.data.user.role === 'ADMIN' && (
            <Link className="mr-4 underline" href="/app/billing">
              Billing
            </Link>
          )}
          <Link className="mr-4 underline" href="/app">
            Calendar
          </Link>
          <Link className="underline" href="/app/invoices">
            Invoices
          </Link>
          {session.data.user.role === 'ADMIN' && (
            <Link className="ml-4 underline" href="/app/analytics">
              Analytics
            </Link>
          )}
          {session.data.user.role === 'ADMIN' && (
            <Link className="ml-4 underline" href="/app/notifications">
              Delivery log
            </Link>
          )}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl p-8">{children}</main>
    </div>
  );
}
