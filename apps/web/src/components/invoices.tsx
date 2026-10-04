'use client';
import { LoadingState } from '@/components/loading-state';
import { useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { invoicePageSchema, invoiceSchema, paymentMethodSchema, type Role } from '@bookwise/shared';
import type { z } from 'zod';
import { apiCall, downloadInvoice } from '@/lib/api';

export function Invoices({ token, role }: { token: string; role: Role }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <InvoiceList token={token} role={role} />
    </QueryClientProvider>
  );
}
function InvoiceList({ token, role }: { token: string; role: Role }) {
  const client = useQueryClient();
  const [status, setStatus] = useState('');
  const [mutationError, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [method, setMethod] = useState<z.infer<typeof paymentMethodSchema>>('CASH');
  const query = useInfiniteQuery({
    queryKey: ['invoices', token, status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam: next }) =>
      apiCall(
        'invoice.list',
        { limit: 25, ...(status ? { status } : {}), ...(next ? { cursor: next } : {}) },
        invoicePageSchema,
        token,
        true,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];
  const loading = query.isFetching;
  const error = mutationError || query.error?.message;
  async function act(id: string, payment: boolean) {
    setBusy(id);
    setError('');
    try {
      if (payment) {
        await apiCall('invoice.recordPayment', { id, method }, invoiceSchema, token);
        await client.invalidateQueries({ queryKey: ['invoices', token] });
      } else await downloadInvoice(id, token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update invoice');
    } finally {
      setBusy(null);
    }
  }
  const money = (row: z.infer<typeof invoiceSchema>) =>
    new Intl.NumberFormat(undefined, { style: 'currency', currency: row.currency }).format(
      row.totalMinor / 100,
    );
  return (
    <section>
      <h1 className="text-3xl font-bold">Invoices</h1>
      <p className="my-3 text-slate-600 dark:text-slate-300">
        {role === 'CUSTOMER'
          ? 'Your appointment invoices and payment receipts.'
          : 'Record payments received by your business. No online payment is collected here.'}
      </p>
      <div className="my-6 flex flex-wrap gap-6">
        <label>
          Status{' '}
          <select
            className="ml-2 rounded border p-2"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All</option>
            {['ISSUED', 'PAID', 'DRAFT', 'VOID'].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        {role !== 'CUSTOMER' && (
          <label>
            Payment received via{' '}
            <select
              className="ml-2 rounded border p-2"
              value={method}
              onChange={(event) => setMethod(paymentMethodSchema.parse(event.target.value))}
            >
              {paymentMethodSchema.options.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && (
        <p role="alert" className="my-4 text-red-600">
          {error}{' '}
          <button
            className="underline"
            onClick={() => {
              setError('');
              void query.refetch();
            }}
          >
            Retry
          </button>
        </p>
      )}
      {loading && <LoadingState />}
      {!loading && !error && !rows.length && (
        <p className="rounded border p-8">No invoices match this filter.</p>
      )}
      <div className="grid gap-4">
        {rows.map((row) => (
          <article
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5"
          >
            <div>
              <h2 className="font-semibold">{row.number}</h2>
              <p className="my-1">
                {money(row)} · {row.status}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Issued {row.issuedAt.toLocaleDateString()}
                {row.paymentMethod ? ` · ${row.paymentMethod}` : ''}
              </p>
            </div>
            <div className="flex gap-3">
              {role !== 'STAFF' && (
                <button
                  disabled={busy !== null}
                  className="rounded border px-4 py-2 disabled:opacity-50"
                  onClick={() => void act(row.id, false)}
                >
                  Download PDF
                </button>
              )}
              {role !== 'CUSTOMER' && row.status === 'ISSUED' && (
                <button
                  disabled={busy !== null}
                  className="rounded bg-teal-700 px-4 py-2 text-white disabled:opacity-50"
                  onClick={() => void act(row.id, true)}
                >
                  {busy === row.id ? 'Recording…' : 'Mark payment received'}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {query.hasNextPage && (
        <button
          disabled={loading}
          className="my-6 underline"
          onClick={() => void query.fetchNextPage()}
        >
          Load more
        </button>
      )}
    </section>
  );
}
