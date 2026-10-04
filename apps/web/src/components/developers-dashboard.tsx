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
  apiScopes,
  apiKeyInputSchema,
  apiKeySchema,
  newApiKeySchema,
  webhookEvents,
  webhookInputSchema,
  webhookEndpointSchema,
  newWebhookSchema,
  webhookDeliverySchema,
  pageSchema,
  billingCurrentSchema,
} from '@bookwise/shared';
import { apiCall } from '@/lib/api';
import { developerText as t } from './developers-copy';
const ok = z.object({ ok: z.literal(true) });
type Action =
  | { kind: 'key' }
  | { kind: 'endpoint' }
  | { kind: 'revoke' | 'retry'; id: string }
  | { kind: 'active'; id: string; isActive: boolean }
  | { kind: 'test'; id: string; event: string };
function Dashboard({ token }: { token: string }) {
  const cache = useQueryClient();
  const [notice, setNotice] = useState('');
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['services:read']);
  const [url, setUrl] = useState('http://127.0.0.1:4010/events');
  const [events, setEvents] = useState<string[]>(['appointment.created']);
  const [keyCursor, setKeyCursor] = useState<string>();
  const [endpointCursor, setEndpointCursor] = useState<string>();
  const [deliveryCursor, setDeliveryCursor] = useState<string>();
  const [endpointId, setEndpointId] = useState<string>();
  const plan = useQuery({
    queryKey: ['developer-plan', token],
    queryFn: () => apiCall('billing.current', {}, billingCurrentSchema, token, true),
  });
  const keys = useQuery({
    queryKey: ['developer-keys', token, keyCursor],
    queryFn: () =>
      apiCall(
        'apiKey.list',
        { limit: 10, cursor: keyCursor },
        pageSchema(apiKeySchema),
        token,
        true,
      ),
  });
  const endpoints = useQuery({
    queryKey: ['developer-endpoints', token, endpointCursor],
    queryFn: () =>
      apiCall(
        'webhookEndpoint.list',
        { limit: 10, cursor: endpointCursor },
        pageSchema(webhookEndpointSchema),
        token,
        true,
      ),
  });
  const deliveries = useQuery({
    queryKey: ['developer-deliveries', token, endpointId, deliveryCursor],
    enabled: !!endpointId,
    queryFn: () =>
      apiCall(
        'webhookEndpoint.deliveries',
        { endpointId, limit: 10, cursor: deliveryCursor },
        pageSchema(webhookDeliverySchema),
        token,
        true,
      ),
    refetchInterval: 5000,
  });
  const mutation = useMutation({
    mutationFn: async (action: Action) => {
      if (action.kind === 'key') {
        const value = await apiCall(
          'apiKey.create',
          apiKeyInputSchema.parse({ name, scopes }),
          newApiKeySchema,
          token,
        );
        setSecret({ label: t.keys, value: value.key });
        setName('');
      } else if (action.kind === 'endpoint') {
        const value = await apiCall(
          'webhookEndpoint.create',
          webhookInputSchema.parse({ url, events }),
          newWebhookSchema,
          token,
        );
        setSecret({ label: t.secret, value: value.secret });
      } else if (action.kind === 'revoke')
        await apiCall('apiKey.revoke', { id: action.id }, ok, token);
      else if (action.kind === 'active')
        await apiCall(
          'webhookEndpoint.setActive',
          { id: action.id, isActive: action.isActive },
          ok,
          token,
        );
      else if (action.kind === 'test')
        await apiCall('webhookEndpoint.test', { id: action.id, event: action.event }, ok, token);
      else await apiCall('webhookEndpoint.retry', { id: action.id }, ok, token);
    },
    onSuccess: (_value, action) => {
      setNotice(action.kind === 'test' || action.kind === 'retry' ? t.queued : t.saved);
      for (const key of ['developer-keys', 'developer-endpoints', 'developer-deliveries'])
        void cache.invalidateQueries({ queryKey: [key, token] });
    },
    onError: (error: Error) =>
      setNotice(
        error instanceof z.ZodError ? error.issues.map((x) => x.message).join('; ') : error.message,
      ),
  });
  const toggle = (values: string[], value: string) =>
    values.includes(value) ? values.filter((x) => x !== value) : [...values, value];
  const pager = (
    cursor: string | undefined,
    next: string | null | undefined,
    set: (value: string | undefined) => void,
  ) => (
    <div className="mt-3 flex gap-4">
      {cursor && (
        <button className="underline" onClick={() => set(undefined)}>
          {t.first}
        </button>
      )}
      {next && (
        <button className="underline" onClick={() => set(next)}>
          {t.next}
        </button>
      )}
    </div>
  );
  const button = 'rounded border px-3 py-2 disabled:opacity-50';
  if (plan.isPending) return <LoadingState />;
  if (plan.error) return <p role="alert">{plan.error.message}</p>;
  const pro = plan.data?.limits.api && plan.data?.limits.webhooks;
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold">{t.title}</h1>
        <p className="my-2">{t.intro}</p>
        <a
          className="underline"
          href={`${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000'}/v1/docs`}
          target="_blank"
          rel="noreferrer"
        >
          {t.docs}
        </a>
      </div>
      {!pro && <p className="rounded border bg-amber-50 text-amber-950 p-4">{t.pro}</p>}
      {notice && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-sm rounded bg-slate-900 p-4 text-white"
        >
          {notice}
          <button className="ml-3 underline" onClick={() => setNotice('')}>
            {t.dismiss}
          </button>
        </div>
      )}
      {secret && (
        <section
          aria-live="polite"
          className="rounded-xl border border-amber-400 bg-amber-50 text-amber-950 p-5"
        >
          <h2 className="font-semibold">{secret.label}</h2>
          <p>{t.oneTime}</p>
          <code className="my-3 block break-all rounded bg-white p-3">{secret.value}</code>
          <div className="flex gap-3">
            <button
              className={button}
              onClick={() =>
                void navigator.clipboard
                  .writeText(secret.value)
                  .then(() => setNotice(t.copied))
                  .catch(() => setNotice(t.failed))
              }
            >
              {t.copy}
            </button>
            <button className={button} onClick={() => setSecret(null)}>
              {t.dismiss}
            </button>
          </div>
        </section>
      )}
      <section className="space-y-4">
        <h2 className="text-xl font-semibold">{t.keys}</h2>
        <form
          method="post"
          className="space-y-3 rounded-xl border p-5"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate({ kind: 'key' });
          }}
        >
          <label className="block">
            {t.keyName}
            <input
              className="ml-3 rounded border p-2"
              required
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <fieldset>
            <legend>{t.scopes}</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {apiScopes.map((scope) => (
                <label key={scope} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={scopes.includes(scope)}
                    onChange={() => setScopes(toggle(scopes, scope))}
                  />
                  {scope}
                </label>
              ))}
            </div>
          </fieldset>
          <button
            className={button}
            disabled={!pro || mutation.isPending || !scopes.length || !!secret}
          >
            {t.createKey}
          </button>
        </form>
        {keys.isPending && <LoadingState />}
        {keys.error && <p role="alert">{keys.error.message}</p>}
        {keys.data?.items.length === 0 && <p>{t.emptyKeys}</p>}
        <ul className="divide-y">
          {keys.data?.items.map((key) => (
            <li key={key.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div>
                <strong>{key.name}</strong> <code>{key.prefix}…</code>
                <p className="text-sm">{key.scopes.join(', ')}</p>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {key.lastUsedAt ? `${t.lastUsed}: ${key.lastUsedAt.toLocaleString()}` : t.never}
                </p>
              </div>
              <button
                className={button}
                disabled={!!key.revokedAt || mutation.isPending}
                onClick={() => mutation.mutate({ kind: 'revoke', id: key.id })}
              >
                {key.revokedAt ? t.revoked : t.revoke}
              </button>
            </li>
          ))}
        </ul>
        {pager(keyCursor, keys.data?.nextCursor, setKeyCursor)}
      </section>
      <section className="space-y-4">
        <h2 className="text-xl font-semibold">{t.endpoints}</h2>
        <p className="text-sm">{t.receiver}</p>
        <form
          method="post"
          className="space-y-3 rounded-xl border p-5"
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate({ kind: 'endpoint' });
          }}
        >
          <label className="block">
            {t.url}
            <input
              className="mt-2 w-full rounded border p-2"
              type="url"
              required
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          <fieldset>
            <legend>{t.events}</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {webhookEvents.map((event) => (
                <label key={event} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={events.includes(event)}
                    onChange={() => setEvents(toggle(events, event))}
                  />
                  {event}
                </label>
              ))}
            </div>
          </fieldset>
          <button
            className={button}
            disabled={!pro || mutation.isPending || !events.length || !!secret}
          >
            {t.createEndpoint}
          </button>
        </form>
        {endpoints.isPending && <LoadingState />}
        {endpoints.error && <p role="alert">{endpoints.error.message}</p>}
        {endpoints.data?.items.length === 0 && <p>{t.emptyEndpoints}</p>}
        <ul className="divide-y">
          {endpoints.data?.items.map((endpoint) => (
            <li key={endpoint.id} className="space-y-3 py-4">
              <p className="break-all font-medium">
                {endpoint.url} · {endpoint.isActive ? t.active : t.inactive}
              </p>
              <p className="text-sm">{endpoint.events.join(', ')}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  className={button}
                  disabled={mutation.isPending || (!endpoint.isActive && !pro)}
                  onClick={() =>
                    mutation.mutate({
                      kind: 'active',
                      id: endpoint.id,
                      isActive: !endpoint.isActive,
                    })
                  }
                >
                  {endpoint.isActive ? t.disable : t.enable}
                </button>
                <button
                  className={button}
                  disabled={!pro || !endpoint.isActive || mutation.isPending}
                  onClick={() =>
                    mutation.mutate({ kind: 'test', id: endpoint.id, event: endpoint.events[0]! })
                  }
                >
                  {t.test}
                </button>
                <button
                  className={button}
                  onClick={() => {
                    setEndpointId(endpoint.id);
                    setDeliveryCursor(undefined);
                  }}
                >
                  {t.log}
                </button>
              </div>
            </li>
          ))}
        </ul>
        {pager(endpointCursor, endpoints.data?.nextCursor, setEndpointCursor)}
      </section>
      <section className="space-y-4">
        <h2 className="text-xl font-semibold">{t.log}</h2>
        <p className="text-sm">{t.deliveryHint}</p>
        {!endpointId ? (
          <p>{t.selectEndpoint}</p>
        ) : (
          <>
            {deliveries.isPending && <LoadingState />}
            {deliveries.error && <p role="alert">{deliveries.error.message}</p>}
            {deliveries.data?.items.length === 0 && <p>{t.emptyDeliveries}</p>}
            <ul className="divide-y">
              {deliveries.data?.items.map((delivery) => (
                <li
                  key={delivery.id}
                  className="flex flex-wrap items-center justify-between gap-4 py-4"
                >
                  <div>
                    <strong>{delivery.event}</strong> · {delivery.status}
                    <p className="text-sm">
                      {t.attempts}: {delivery.attempts} · {t.response}:{' '}
                      {delivery.lastResponseCode ?? '—'}
                    </p>
                    <time className="text-sm">{delivery.createdAt.toLocaleString()}</time>
                    {delivery.nextRetryAt && (
                      <p>
                        {t.nextRetry}: {delivery.nextRetryAt.toLocaleString()}
                      </p>
                    )}
                  </div>
                  <button
                    className={button}
                    disabled={
                      !pro ||
                      mutation.isPending ||
                      !['FAILED', 'SKIPPED'].includes(delivery.status) ||
                      !!delivery.nextRetryAt
                    }
                    onClick={() => mutation.mutate({ kind: 'retry', id: delivery.id })}
                  >
                    {t.retry}
                  </button>
                </li>
              ))}
            </ul>
            {pager(deliveryCursor, deliveries.data?.nextCursor, setDeliveryCursor)}
          </>
        )}
      </section>
    </div>
  );
}
export function DevelopersDashboard(props: { token: string }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Dashboard {...props} />
    </QueryClientProvider>
  );
}
