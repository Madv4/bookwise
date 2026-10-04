'use client';
import { LoadingState } from '@/components/loading-state';
import { useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { z } from 'zod';
import {
  billingCurrentSchema,
  billingHistorySchema,
  checkoutResultSchema,
  planCatalogSchema,
} from '@bookwise/shared';
import { apiCall } from '@/lib/api';

const ok = z.object({ ok: z.literal(true) });
function Content({ token }: { token: string }) {
  const [notice, setNotice] = useState('');
  const toast = { success: setNotice, error: setNotice };
  const cache = useQueryClient();
  const [cursor, setCursor] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const current = useQuery({
    queryKey: ['billing', token],
    queryFn: () => apiCall('billing.current', {}, billingCurrentSchema, token, true),
    refetchInterval: pending ? 2000 : 30000,
  });
  const plans = useQuery({
    queryKey: ['billing-plans', token],
    queryFn: () => apiCall('billing.plans', { limit: 25 }, planCatalogSchema, token, true),
  });
  const history = useQuery({
    queryKey: ['billing-history', token, cursor],
    queryFn: () =>
      apiCall('billing.history', { limit: 10, cursor }, billingHistorySchema, token, true),
    refetchInterval: pending ? 2000 : false,
  });
  const action = useMutation({
    mutationFn: async (kind: 'upgrade' | 'cancel' | 'renew' | 'fail' | 'expire') => {
      if (kind === 'upgrade') {
        const result = await apiCall('billing.startCheckout', {}, checkoutResultSchema, token);
        window.location.assign(result.checkoutUrl);
        return;
      }
      const id = current.data?.gatewaySubscriptionId;
      if (!id) throw new Error('Start a simulated checkout first');
      await apiCall(
        kind === 'cancel' ? 'billing.cancel' : 'billing.advance',
        kind === 'cancel' ? { id } : { id, scenario: kind, requestId: crypto.randomUUID() },
        ok,
        token,
      );
    },
    onSuccess: () => {
      setPending(true);
      toast.success('Simulation queued. The worker will update your subscription.');
      void cache.invalidateQueries({ queryKey: ['billing', token] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  if (current.isPending) return <LoadingState />;
  if (current.error || !current.data)
    return <p role="alert">{current.error?.message ?? 'Could not load billing'}</p>;
  const data = current.data;
  const meter = (label: string, count: number, limit: number | null) => (
    <div className="rounded-xl border p-5">
      <h2 className="font-medium">{label}</h2>
      <p className="my-3 text-2xl">
        {count} / {limit ?? 'Unlimited'}
      </p>
      {limit !== null && (
        <progress
          aria-label={label}
          className="w-full accent-teal-600"
          value={Math.min(count, limit)}
          max={limit}
        />
      )}
      {limit !== null && count > limit && (
        <p className="text-amber-700">Over the current plan limit</p>
      )}
    </div>
  );
  return (
    <div className="space-y-8">
      {notice && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg bg-slate-900 p-4 text-white"
        >
          {notice}
          <button className="ml-3 underline" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}
      <div>
        <h1 className="text-3xl font-semibold">Billing & plans</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-300">
          Local simulation. No money is collected and no payment account is required.
        </p>
      </div>
      <section className="rounded-xl border bg-teal-50 p-6 dark:bg-teal-950">
        <h2 className="text-xl font-semibold">{data.planKey} plan</h2>
        <p>Status: {data.status.toLowerCase().replace('_', ' ')}</p>
        {data.currentPeriodEnd && (
          <p>
            {data.cancelAtPeriodEnd ? 'Cancels at period end' : 'Billing period ends'}:{' '}
            {data.currentPeriodEnd.toLocaleString()}
          </p>
        )}
        {data.planKey === 'PRO' && data.gatewaySubscriptionId && (
          <button
            disabled={action.isPending || data.cancelAtPeriodEnd}
            className="mt-4 rounded border bg-white dark:bg-slate-900 px-4 py-2 disabled:opacity-50"
            onClick={() => action.mutate('cancel')}
          >
            {data.cancelAtPeriodEnd ? 'Cancellation scheduled' : 'Cancel at period end'}
          </button>
        )}
      </section>
      <p>
        Monthly usage resets on the first day of the month in your business timezone. Cancellations
        do not refund booking usage.
      </p>
      <section className="grid gap-4 md:grid-cols-3">
        {meter('Appointments this month', data.appointments, data.limits.appointments)}
        {meter('Staff profiles', data.staffCount, data.limits.staff)}
        {meter('API requests this month', data.apiRequests, null)}
      </section>
      {data.readOnlyStaffIds.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 text-amber-950 p-4">
          <strong>{data.readOnlyStaffIds.length} excess staff profiles are read-only.</strong>
          <p>
            Your earliest staff profiles stay enabled. Upgrade to restore access or deactivate
            excess profiles in setup. Existing data is retained.
          </p>
        </div>
      )}
      <section>
        <h2 className="mb-4 text-xl font-semibold">Choose your plan</h2>
        {plans.error && <p role="alert">{plans.error.message}</p>}
        <div className="grid gap-4 md:grid-cols-2">
          {plans.data?.items.map((plan) => (
            <article className="rounded-xl border p-6" key={plan.id}>
              <h3 className="text-lg font-semibold">{plan.name}</h3>
              <p className="my-2 text-2xl">
                {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
                  plan.priceMinor / 100,
                )}{' '}
                / month <span className="text-sm">(simulated)</span>
              </p>
              <p>
                {plan.limits.staff ?? 'Unlimited'} staff · {plan.limits.appointments}{' '}
                appointments/month
              </p>
              <p>
                {plan.limits.exports
                  ? 'Exports, advanced analytics, API and webhooks'
                  : 'Basic analytics; no exports or API access'}
              </p>
              {plan.key === 'PRO' && data.planKey !== 'PRO' && (
                <button
                  className="mt-4 rounded bg-teal-700 px-5 py-2 text-white disabled:opacity-50"
                  disabled={action.isPending}
                  onClick={() => action.mutate('upgrade')}
                >
                  Try simulated PRO checkout
                </button>
              )}
            </article>
          ))}
        </div>
      </section>
      <section>
        <h2 className="mb-3 text-xl font-semibold">Subscription history</h2>
        {history.isPending && <p>Loading history…</p>}
        {history.error && <p role="alert">{history.error.message}</p>}
        {history.data?.items.length === 0 && <p>No billing events yet.</p>}
        <ul className="divide-y">
          {history.data?.items.map((event) => (
            <li key={event.id} className="flex justify-between gap-4 py-3">
              <span>{event.type.replaceAll('.', ' ').replaceAll('_', ' ')}</span>
              <time>{event.createdAt.toLocaleString()}</time>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex gap-4">
          {cursor && (
            <button className="underline" onClick={() => setCursor(undefined)}>
              First page
            </button>
          )}
          {history.data?.nextCursor && (
            <button className="underline" onClick={() => setCursor(history.data!.nextCursor!)}>
              Next page
            </button>
          )}
        </div>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Pages use stable event ID order. Event timestamps show arrival time.
        </p>
      </section>
      {data.devTools && data.gatewaySubscriptionId && (
        <section className="rounded-xl border border-dashed p-5">
          <h2 className="font-semibold">Development: advance time</h2>
          <p className="mb-4 text-sm">
            Simulate the next renewal, a failed renewal with a grace period, or immediate expiry.
          </p>
          <div className="flex flex-wrap gap-3">
            {(['renew', 'fail', 'expire'] as const).map((kind) => (
              <button
                disabled={action.isPending}
                key={kind}
                className="rounded border px-4 py-2 disabled:opacity-50"
                onClick={() => action.mutate(kind)}
              >
                {kind === 'renew'
                  ? 'Simulate renewal'
                  : kind === 'fail'
                    ? 'Simulate renewal failure'
                    : 'Simulate expiry'}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function BillingDashboard(props: { token: string }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Content {...props} />
    </QueryClientProvider>
  );
}
