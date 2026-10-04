'use client';
import { LoadingState } from '@/components/loading-state';
import Link from 'next/link';
import { useState } from 'react';
import { QueryClient, QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { checkoutSchema } from '@bookwise/shared';
import { apiCall } from '@/lib/api';

function Content({
  id,
  checkoutToken,
  token,
}: {
  id: string;
  checkoutToken: string;
  token: string;
}) {
  const [notice, setNotice] = useState('');
  const toast = { success: setNotice, error: setNotice };
  const input = { id, token: checkoutToken };
  const details = useQuery({
    queryKey: ['checkout', id, token],
    queryFn: () => apiCall('billing.checkout', input, checkoutSchema, token, true),
  });
  const action = useMutation({
    mutationFn: (choice: 'success' | 'decline' | 'cancel') =>
      apiCall(
        'billing.checkoutAction',
        { ...input, action: choice },
        z.object({ ok: z.literal(true) }),
        token,
      ),
    onSuccess: () => {
      toast.success('Simulation recorded');
      void details.refetch();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <main className="mx-auto my-16 max-w-lg space-y-6 rounded-2xl border bg-white p-8 shadow-sm dark:bg-slate-900">
      {notice && (
        <p role="status" className="rounded bg-slate-100 p-3 dark:bg-slate-800">
          {notice}
        </p>
      )}
      <span className="rounded bg-amber-100 text-amber-950 px-3 py-1 text-sm font-semibold">
        SIMULATED CHECKOUT
      </span>
      <h1 className="text-3xl font-semibold">BookWise PRO</h1>
      <p>This is a local demonstration. No real card details or money are used.</p>
      {details.isPending && <LoadingState />}
      {details.error && <p role="alert">{details.error.message}</p>}
      {details.data && (
        <>
          <p className="text-3xl font-semibold">
            {new Intl.NumberFormat('en-IN', {
              style: 'currency',
              currency: details.data.currency,
            }).format(details.data.amountMinor / 100)}{' '}
            <span className="text-base">/ month</span>
          </p>
          <p>Checkout expires {details.data.expiresAt.toLocaleString()}</p>
          {details.data.status === 'TRIALING' ? (
            <div className="grid gap-3">
              {(['success', 'decline', 'cancel'] as const).map((choice) => (
                <button
                  key={choice}
                  disabled={action.isPending || details.data!.expiresAt.getTime() <= Date.now()}
                  className={`rounded-lg border px-4 py-3 disabled:opacity-50 ${choice === 'success' ? 'bg-teal-700 text-white' : ''}`}
                  onClick={() => action.mutate(choice)}
                >
                  {choice === 'success'
                    ? 'Pay successfully'
                    : choice === 'decline'
                      ? 'Simulate card declined'
                      : 'Simulate cancel'}
                </button>
              ))}
            </div>
          ) : (
            <p role="status" className="rounded bg-slate-100 p-4 dark:bg-slate-800">
              {details.data.status === 'ACTIVE'
                ? 'Payment simulated successfully.'
                : 'Checkout ended without payment.'}{' '}
              The local worker delivers billing events asynchronously. Return to billing to see the
              result.
            </p>
          )}
        </>
      )}
      <Link className="block underline" href="/app/billing">
        Return to billing
      </Link>
    </main>
  );
}

export function MockCheckout(props: { id: string; checkoutToken: string; token: string }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Content {...props} />
    </QueryClientProvider>
  );
}
