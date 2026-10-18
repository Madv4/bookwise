import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { idSchema, roleSchema } from '@bookwise/shared';
import { DashboardNavigation } from '@/components/dashboard-navigation';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = z
    .object({
      accessToken: z.string().min(1),
      user: z.object({ id: idSchema, tenantId: idSchema, role: roleSchema }),
    })
    .safeParse(await auth());
  if (!session.success) redirect('/login');
  return (
    <div className="dashboard-shell">
      <DashboardNavigation
        admin={session.data.user.role === 'ADMIN'}
        token={session.data.accessToken}
        tenantId={session.data.user.tenantId}
      />
      <div className="dashboard-main">
        <main className="dashboard-content">{children}</main>
      </div>
    </div>
  );
}
