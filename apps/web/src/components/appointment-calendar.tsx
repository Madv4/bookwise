'use client';
import { LoadingState } from '@/components/loading-state';
import { useEffect, useState, useRef } from 'react';
import { appointmentSchema, pageSchema } from '@bookwise/shared';
import { z } from 'zod';
import { apiCall } from '@/lib/api';
import { Badge, EmptyState } from '@/components/ui';
type Appointment = z.infer<typeof appointmentSchema>;
const field = 'bw-field';
export function AppointmentCalendar({
  token,
  role,
}: {
  token: string;
  role: 'ADMIN' | 'STAFF' | 'CUSTOMER';
}) {
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [days, setDays] = useState(1);
  const [items, setItems] = useState<Appointment[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [dragged, setDragged] = useState<Appointment | null>(null);
  const [pending, setPending] = useState(false);
  async function load(next?: string) {
    if (!date) return;
    setLoading(true);
    setError('');
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + days);
    try {
      const result = await apiCall(
        'appointment.list',
        {
          from: start.toISOString(),
          to: end.toISOString(),
          limit: 50,
          sort: 'asc',
          ...(next ? { cursor: next } : {}),
        },
        pageSchema(appointmentSchema),
        token,
        true,
      );
      setItems((previous) => (next ? [...previous, ...result.items] : result.items));
      setCursor(result.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load appointments');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [date, days, refresh]);
  async function move(hour: number) {
    if (!dragged) return;
    setPending(true);
    const start = new Date(`${date}T00:00:00`);
    start.setHours(hour);
    try {
      await apiCall(
        'appointment.reschedule',
        { id: dragged.id, staffProfileId: dragged.staffProfileId, startsAt: start.toISOString() },
        appointmentSchema,
        token,
      );
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not move appointment');
    } finally {
      setDragged(null);
      setPending(false);
    }
  }
  return (
    <section>
      <div className="bw-page-header">
        <div>
          <h1>
            {role === 'CUSTOMER'
              ? 'Your appointments'
              : role === 'STAFF'
                ? 'My calendar'
                : 'Appointments'}
          </h1>
          <p>
            Times are shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Choose a date and
            view to plan your day.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label>
            <span className="sr-only">Calendar date</span>
            <input
              type="date"
              className={field}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label>
            <span className="sr-only">Calendar view</span>
            <select
              className={field}
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
            >
              <option value={1}>Day</option>
              <option value={7}>Week</option>
              <option value={365}>Year</option>
            </select>
          </label>
        </div>
      </div>
      <p role="alert" className="text-danger-ink">
        {error}
      </p>
      {loading && <LoadingState />}
      {error && (
        <button className="my-3 underline" onClick={() => void load()}>
          Try again
        </button>
      )}
      {!loading && !error && !items.length && (
        <EmptyState>No appointments in this period.</EmptyState>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_160px]">
        <div className="space-y-4">
          {items.map((item) => (
            <article
              key={item.id}
              draggable={
                role !== 'CUSTOMER' && !pending && ['PENDING', 'CONFIRMED'].includes(item.status)
              }
              onDragStart={() => setDragged(item)}
              className="bw-card p-5"
            >
              <div className="flex flex-wrap justify-between gap-3">
                <h2 className="font-semibold">{item.guestName ?? 'Customer appointment'}</h2>
                <Badge
                  tone={
                    item.status === 'COMPLETED' || item.status === 'CONFIRMED'
                      ? 'success'
                      : item.status === 'CANCELLED' || item.status === 'NO_SHOW'
                        ? 'danger'
                        : 'warning'
                  }
                >
                  {item.status}
                </Badge>
              </div>
              <p className="my-3">
                {item.startsAt.toLocaleString()} · {item.durationMinutes} min
              </p>
              <AppointmentActions
                item={item}
                role={role}
                token={token}
                updated={() => setRefresh((value) => value + 1)}
              />
            </article>
          ))}
          {cursor && (
            <button className="underline" onClick={() => void load(cursor)}>
              Load more
            </button>
          )}
        </div>
        {role !== 'CUSTOMER' && days === 1 && items.length > 0 && (
          <aside aria-label="Reschedule by dragging">
            <p className="mb-2 text-xs text-muted">
              Drag to a time, or use the accessible reschedule form.
            </p>
            {Array.from({ length: 12 }, (_value, index) => index + 8).map((hour) => (
              <div
                key={hour}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  void move(hour);
                }}
                className="mb-2 rounded border border-dashed p-3 text-center text-sm"
              >
                {String(hour).padStart(2, '0')}:00
              </div>
            ))}
          </aside>
        )}
      </div>
    </section>
  );
}
function AppointmentActions({
  item,
  role,
  token,
  updated,
}: {
  item: Appointment;
  role: 'ADMIN' | 'STAFF' | 'CUSTOMER';
  token: string;
  updated: () => void;
}) {
  const panelRef = useRef<HTMLFormElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const [panel, setPanel] = useState<'move' | 'cancel' | 'note' | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (panel) {
      triggerRef.current = document.activeElement as HTMLElement;
      panelRef.current?.querySelector('input')?.focus();
    } else {
      triggerRef.current?.focus();
    }
  }, [panel]);
  async function action(
    procedure: string,
    input: unknown,
    output: z.ZodType<unknown> = appointmentSchema,
  ) {
    setPending(true);
    setError('');
    try {
      await apiCall(procedure, input, output, token);
      setPanel(null);
      updated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes');
    } finally {
      setPending(false);
    }
  }
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (panel === 'move')
      void action('appointment.reschedule', {
        id: item.id,
        staffProfileId: item.staffProfileId,
        startsAt: new Date(String(data.get('value'))).toISOString(),
      });
    if (panel === 'cancel')
      void action('appointment.cancel', { id: item.id, reason: data.get('value') });
    if (panel === 'note')
      void action(
        'appointment.privateNote',
        { id: item.id, note: data.get('value') },
        z.object({ ok: z.literal(true) }),
      );
  }
  const active = ['PENDING', 'CONFIRMED'].includes(item.status);
  return (
    <div>
      <div className="flex flex-wrap gap-4 text-sm">
        {active && (
          <>
            <button disabled={pending} className="underline" onClick={() => setPanel('move')}>
              Reschedule
            </button>
            <button
              disabled={pending}
              className="text-danger-ink underline"
              onClick={() => setPanel('cancel')}
            >
              Cancel
            </button>
          </>
        )}
        {role !== 'CUSTOMER' && (
          <>
            <button className="underline" onClick={() => setPanel('note')}>
              Private note
            </button>
            {(item.status === 'PENDING'
              ? ['CONFIRMED']
              : item.status === 'CONFIRMED'
                ? ['COMPLETED', 'NO_SHOW']
                : []
            ).map((status) => (
              <button
                disabled={pending}
                key={status}
                className="underline"
                onClick={() => void action('appointment.status', { id: item.id, status })}
              >
                Mark {status.toLowerCase().replace('_', ' ')}
              </button>
            ))}
          </>
        )}
      </div>
      {panel && (
        <form
          method="post"
          ref={panelRef}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setPanel(null);
          }}
          onSubmit={submit}
          className="mt-4 flex flex-wrap items-end gap-3"
        >
          <label>
            {panel === 'move'
              ? 'New date and time'
              : panel === 'cancel'
                ? 'Cancellation reason'
                : 'Private note'}
            <input
              name="value"
              type={panel === 'move' ? 'datetime-local' : 'text'}
              required
              className={`${field} ml-2`}
              maxLength={panel === 'note' ? 5000 : 500}
            />
          </label>
          <button disabled={pending} className="bw-button bw-button-primary">
            {pending ? 'Saving…' : 'Save'}
          </button>
          <button type="button" onClick={() => setPanel(null)} className="underline">
            Close form
          </button>
        </form>
      )}
      <p role="alert" className="mt-3 text-sm text-danger-ink">
        {error}
      </p>
    </div>
  );
}
