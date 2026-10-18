'use client';
import { useEffect, useState, useRef } from 'react';
import { LoadingState } from '@/components/loading-state';
import { Bell } from 'lucide-react';
import { z } from 'zod';
import { apiCall } from '@/lib/api';
import { PageHeader } from '@/components/ui';
const rowSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  readAt: z.date().nullable(),
});
export function Notifications({ token }: { token: string }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(false);
  const [count, setCount] = useState(0);
  const [rows, setRows] = useState<z.infer<typeof rowSchema>[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const poll = () =>
      void apiCall('tenant.unreadCount', {}, z.object({ count: z.number() }), token, true)
        .then((value) => {
          if (active) setCount(value.count);
        })
        .catch(() => {
          if (active) setError('Notifications unavailable');
        });
    poll();
    const timer = setInterval(poll, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token]);
  async function show() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setLoading(true);
    setError('');
    try {
      const result = await apiCall(
        'tenant.notifications',
        { limit: 25 },
        z.object({ items: z.array(rowSchema) }),
        token,
        true,
      );
      setRows(result.items);
    } catch {
      setError('Could not load notifications');
    } finally {
      setLoading(false);
    }
  }
  async function read(id: string) {
    try {
      await apiCall('tenant.readNotification', { id }, z.object({ ok: z.literal(true) }), token);
      setRows((previous) =>
        previous.map((row) => (row.id === id ? { ...row, readAt: new Date() } : row)),
      );
      setCount((value) => Math.max(0, value - 1));
    } catch {
      setError('Could not mark notification read');
    }
  }
  return (
    <div
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <button
        ref={buttonRef}
        onClick={() => void show()}
        aria-expanded={open}
        aria-label={`Notifications, ${count} unread`}
        className="flex items-center gap-2 rounded border p-2"
      >
        <Bell size={18} />
        <span>{count}</span>
      </button>
      {open && (
        <section
          aria-label="Notifications"
          className="absolute right-0 z-20 mt-3 max-h-96 w-80 max-w-[calc(100vw-3rem)] overflow-auto rounded-xl border bg-surface p-4 shadow-xl dark:bg-surface"
        >
          <p role="alert">{error}</p>
          {loading && <LoadingState />}
          {!loading && !error && !rows.length && <p>No notifications yet.</p>}
          {rows.map((row) => (
            <article key={row.id} className="border-b py-4">
              <h2 className="font-semibold">{row.title}</h2>
              <p className="my-2 whitespace-pre-line text-sm">{row.body}</p>
              {!row.readAt && (
                <button className="text-sm underline" onClick={() => void read(row.id)}>
                  Mark read
                </button>
              )}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
export function NotificationLog({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const schema = z.object({
    id: z.string(),
    type: z.string(),
    status: z.string(),
    error: z.string().nullable(),
  });
  const [rows, setRows] = useState<z.infer<typeof schema>[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  async function load(next?: string) {
    setLoading(true);
    setError('');
    try {
      const data = await apiCall(
        'tenant.notificationLog',
        { limit: 25, ...(next ? { cursor: next } : {}) },
        z.object({ items: z.array(schema), nextCursor: z.string().nullable() }),
        token,
        true,
      );
      setRows((previous) => (next ? [...previous, ...data.items] : data.items));
      setCursor(data.nextCursor);
    } catch {
      setError('Could not load delivery history');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [token]);
  async function retry(id: string) {
    try {
      await apiCall('tenant.retryNotification', { id }, z.object({ ok: z.literal(true) }), token);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed');
    }
  }
  return (
    <section>
      <PageHeader
        title="Notification delivery log"
        description="Review reminder and email delivery status, with a quick retry for failures."
      />
      <p role="alert">{error}</p>
      {loading && <LoadingState />}
      {error && (
        <button className="underline" onClick={() => void load()}>
          Try again
        </button>
      )}
      {!loading && !error && !rows.length && <p>No deliveries yet.</p>}
      {rows.map((row) => (
        <article key={row.id} className="my-4 rounded border p-4">
          <strong>{row.type}</strong> · {row.status}
          <p className="my-2 text-sm text-danger-ink">{row.error}</p>
          {row.status === 'FAILED' && (
            <button className="underline" onClick={() => void retry(row.id)}>
              Retry delivery
            </button>
          )}
        </article>
      ))}
      {cursor && (
        <button className="underline" onClick={() => void load(cursor)}>
          Load more
        </button>
      )}
    </section>
  );
}
