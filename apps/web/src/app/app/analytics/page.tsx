import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { settingsSchema } from '@bookwise/shared';
import { apiCall } from '@/lib/api';
import { AnalyticsDashboard } from '@/components/analytics-dashboard';
export default async function AnalyticsPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');
  if (session.user.role !== 'ADMIN') redirect('/app');
  const settings = await apiCall('tenant.settings', {}, settingsSchema, session.accessToken, true);
  return (
    <AnalyticsDashboard
      token={session.accessToken}
      timezone={settings.timezone}
      currency={settings.currency}
    />
  );
}
