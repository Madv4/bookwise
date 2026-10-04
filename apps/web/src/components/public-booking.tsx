'use client';
import { LoadingState } from '@/components/loading-state';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import {
  bookingInputSchema,
  bookingResultSchema,
  serviceSchema,
  slotSchema,
  appointmentSchema,
  pageSchema,
} from '@bookwise/shared';
import { apiCall } from '@/lib/api';
import { getSession, signIn } from 'next-auth/react';
type Slot = z.infer<typeof slotSchema>;
const text = {
  heading: 'Book a little time for yourself.',
  service: 'Choose a service',
  staff: 'Choose your professional',
  any: 'Any available',
  date: 'Choose a date',
  details: 'Your details',
  confirm: 'Confirm booking',
  pending: 'Booking…',
  noSlots: 'No times available on this date. Try another date or professional.',
  loading: 'Finding available times…',
  error: 'Could not load availability. Please try again.',
  success: 'You’re booked.',
  manage: 'Manage your booking',
  more: 'Show more services',
};
const fieldClass =
  'mt-2 w-full rounded-lg border border-slate-300 bg-transparent p-3 dark:border-slate-600';
export function PublicBooking({
  slug,
  business,
}: {
  slug: string;
  business: {
    id: string;
    name: string;
    timezone: string;
    currency: string;
    address: string | null;
  };
}) {
  const [accessToken, setAccessToken] = useState<string | undefined>();
  useEffect(() => {
    void getSession().then((session) => {
      if (session?.user.tenantId === business.id) setAccessToken(session.accessToken);
    });
  }, [business.id]);
  const [services, setServices] = useState<z.infer<typeof serviceSchema>[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState('');
  const [staffId, setStaffId] = useState('ANY');
  const [staff, setStaff] = useState<{ id: string; displayName: string }[]>([]);
  const [date, setDate] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [error, setError] = useState('');
  const [bookingError, setBookingError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [servicesLoading, setServicesLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<z.infer<typeof bookingResultSchema> | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  async function loadServices(next?: string) {
    try {
      const data = await apiCall(
        'service.publicList',
        { slug, limit: 50, ...(next ? { cursor: next } : {}) },
        pageSchema(serviceSchema),
        undefined,
        true,
      );
      setServices((previous) => (next ? [...previous, ...data.items] : data.items));
      setCursor(data.nextCursor);
    } catch {
      setError(text.error);
    } finally {
      setServicesLoading(false);
    }
  }
  useEffect(() => {
    void loadServices();
  }, [slug]);
  useEffect(() => {
    if (!serviceId) return;
    let live = true;
    setStaffId('ANY');
    void apiCall(
      'staff.publicList',
      { slug, serviceId, limit: 100 },
      pageSchema(z.object({ id: z.string(), displayName: z.string() })),
      undefined,
      true,
    )
      .then((data) => {
        if (live) setStaff(data.items);
      })
      .catch(() => {
        if (live) setError(text.error);
      });
    return () => {
      live = false;
    };
  }, [slug, serviceId]);
  useEffect(() => {
    setSelected(null);
    setSlots([]);
    if (!serviceId || !date) return;
    let live = true;
    setLoading(true);
    setError('');
    void apiCall(
      'availability.publicSlots',
      { slug, search: { serviceId, staffProfileId: staffId, from: date, to: date } },
      z.array(slotSchema),
      undefined,
      true,
    )
      .then((data) => {
        if (live) setSlots(data);
      })
      .catch(() => {
        if (live) setError(text.error);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [slug, serviceId, staffId, date, refresh]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setPending(true);
    setError('');
    setBookingError('');
    setFieldErrors({});
    const form = new FormData(event.currentTarget);
    const parsed = bookingInputSchema.safeParse({
      serviceId,
      staffProfileId: staffId,
      startsAt: selected.startsAt,
      idempotencyKey: key,
      guestName: form.get('name'),
      guestEmail: form.get('email'),
      guestPhone: form.get('phone') || undefined,
      notes: form.get('notes') || undefined,
    });
    if (!parsed.success) {
      const errors = Object.fromEntries(
        parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
      );
      setFieldErrors(errors);
      const first = parsed.error.issues[0]?.path[0];
      const names: Record<string, string> = {
        guestName: 'name',
        guestEmail: 'email',
        guestPhone: 'phone',
        notes: 'notes',
      };
      const control = event.currentTarget.elements.namedItem(names[String(first)] ?? 'name');
      if (control instanceof HTMLElement) control.focus();
      setPending(false);
      return;
    }
    try {
      setResult(
        await apiCall(
          accessToken ? 'appointment.book' : 'appointment.publicBook',
          accessToken ? parsed.data : { slug, booking: parsed.data },
          bookingResultSchema,
          accessToken,
        ),
      );
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : text.error);
      setRefresh((previous) => previous + 1);
    } finally {
      setPending(false);
    }
  }
  if (result)
    return (
      <section className="rounded-2xl border border-teal-600/30 bg-teal-600/5 p-10">
        <h1 className="text-3xl font-bold">{text.success}</h1>
        <p className="my-5">
          {result.appointment.startsAt.toLocaleString(undefined, {
            dateStyle: 'full',
            timeStyle: 'short',
          })}{' '}
          · {viewerZone}
        </p>
        <p className="mb-6">Save this private link to reschedule or cancel.</p>
        <a
          href={`/b/${slug}/manage?id=${result.appointment.id}&token=${encodeURIComponent(result.manageToken)}`}
          className="rounded-lg bg-teal-700 px-5 py-3 text-white"
        >
          {text.manage}
        </a>
      </section>
    );
  return (
    <section>
      <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-teal-600">
        {business.name}
      </p>
      <h1 className="max-w-xl text-4xl font-bold leading-tight">{text.heading}</h1>
      <p className="mt-4 opacity-70">{business.address}</p>
      <p className="mt-2 text-sm opacity-70">
        Business timezone: {business.timezone}. Available dates use the business timezone;
        appointment times below use {viewerZone}.
      </p>
      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        <div className="space-y-6">
          {servicesLoading && <LoadingState label="Loading services…" />}
          {!servicesLoading && !error && !services.length && (
            <p role="status">This business has no bookable services yet. Please check back soon.</p>
          )}
          <label className="block font-semibold">
            {text.service}
            <select
              className={fieldClass}
              value={serviceId}
              onChange={(event) => setServiceId(event.target.value)}
            >
              <option value="">Select a service</option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name} · {service.durationMinutes} min ·{' '}
                  {new Intl.NumberFormat('en-IN', {
                    style: 'currency',
                    currency: service.currency,
                  }).format(service.priceMinor / 100)}
                </option>
              ))}
            </select>
          </label>
          {cursor && (
            <button className="underline" onClick={() => void loadServices(cursor)}>
              {text.more}
            </button>
          )}
          <label className="block font-semibold">
            {text.staff}
            <select
              className={fieldClass}
              value={staffId}
              onChange={(event) => setStaffId(event.target.value)}
            >
              <option value="ANY">{text.any}</option>
              {staff.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.displayName}
                </option>
              ))}
            </select>
          </label>
          <label className="block font-semibold">
            {text.date}
            <input
              type="date"
              required
              className={fieldClass}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          {loading ? (
            <LoadingState />
          ) : (
            <fieldset>
              <legend className="mb-3 font-semibold">Available times</legend>
              {!slots.length && serviceId && date && <p>{text.noSlots}</p>}
              <div className="flex flex-wrap gap-2">
                {slots.map((slot) => (
                  <button
                    key={slot.startsAt}
                    type="button"
                    aria-pressed={selected?.startsAt === slot.startsAt}
                    onKeyDown={(event) => {
                      if (
                        ![
                          'ArrowRight',
                          'ArrowLeft',
                          'ArrowUp',
                          'ArrowDown',
                          'Home',
                          'End',
                        ].includes(event.key)
                      )
                        return;
                      event.preventDefault();
                      const buttons = Array.from(
                        event.currentTarget.parentElement!.querySelectorAll('button'),
                      );
                      const index = buttons.indexOf(event.currentTarget);
                      const next =
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? buttons.length - 1
                            : (index +
                                (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1) +
                                buttons.length) %
                              buttons.length;
                      buttons[next]?.focus();
                    }}
                    onClick={() => setSelected(slot)}
                    className={`rounded-lg border px-4 py-3 ${selected?.startsAt === slot.startsAt ? 'bg-teal-700 text-white' : 'border-teal-600/30'}`}
                  >
                    {new Date(slot.startsAt).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                      timeZoneName: 'short',
                    })}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
        </div>
        <form
          method="post"
          onSubmit={submit}
          className="rounded-2xl border border-slate-200 p-6 dark:border-slate-700"
        >
          <h2 className="mb-5 text-xl font-semibold">{text.details}</h2>
          {[
            { name: 'name', label: 'Full name', type: 'text', required: true },
            { name: 'email', label: 'Email address', type: 'email', required: true },
            { name: 'phone', label: 'Phone (optional)', type: 'tel', required: false },
            {
              name: 'notes',
              label: 'Anything we should know? (optional)',
              type: 'text',
              required: false,
            },
          ].map((field) => (
            <label key={field.name} className="mb-5 block text-sm">
              {field.label}
              <input
                aria-invalid={
                  !!fieldErrors[
                    field.name === 'notes'
                      ? 'notes'
                      : 'guest' + field.name[0]!.toUpperCase() + field.name.slice(1)
                  ]
                }
                aria-describedby={'booking-' + field.name + '-error'}
                name={field.name}
                type={field.type}
                required={field.required}
                maxLength={field.name === 'notes' ? 2000 : 254}
                className={fieldClass}
              />
              <span
                id={'booking-' + field.name + '-error'}
                role="alert"
                className="block text-red-600"
              >
                {
                  fieldErrors[
                    field.name === 'notes'
                      ? 'notes'
                      : 'guest' + field.name[0]!.toUpperCase() + field.name.slice(1)
                  ]
                }
              </span>
            </label>
          ))}
          <p role="alert" className="mb-4 text-sm text-red-600">
            {bookingError || error}
          </p>
          <button
            disabled={!selected || pending}
            className="w-full rounded-lg bg-teal-700 p-3 font-semibold text-white disabled:opacity-40"
          >
            {pending ? text.pending : text.confirm}
          </button>
        </form>
      </div>
    </section>
  );
}
export function ManageBooking({ slug, id, token }: { slug: string; id: string; token: string }) {
  const [appointment, setAppointment] = useState<z.infer<typeof appointmentSchema> | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    void apiCall('appointment.manage', { slug, id, token }, appointmentSchema, undefined, true)
      .then(setAppointment)
      .catch((err) => setError(err instanceof Error ? err.message : text.error));
  }, [slug, id, token]);
  async function cancel(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    try {
      const form = new FormData(event.currentTarget);
      setAppointment(
        await apiCall(
          'appointment.publicCancel',
          { slug, id, token, reason: form.get('reason') },
          appointmentSchema,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : text.error);
    } finally {
      setPending(false);
    }
  }
  return (
    <section>
      <h1 className="mb-6 text-3xl font-bold">Your appointment</h1>
      <p role="alert" className="text-red-600">
        {error}
      </p>
      {appointment ? (
        <>
          <p className="text-lg">{appointment.startsAt.toLocaleString()}</p>
          <p className="my-4">Status: {appointment.status}</p>
          {['PENDING', 'CONFIRMED'].includes(appointment.status) && (
            <div>
              <PublicReschedule
                slug={slug}
                id={id}
                token={token}
                appointment={appointment}
                saved={setAppointment}
              />
              <form method="post" onSubmit={cancel}>
                <label className="block">
                  Cancellation reason
                  <input name="reason" required maxLength={500} className={fieldClass} />
                </label>
                <button
                  disabled={pending}
                  className="mt-5 rounded border border-red-600 px-5 py-3 text-red-600"
                >
                  {pending ? 'Cancelling…' : 'Cancel appointment'}
                </button>
              </form>
            </div>
          )}
        </>
      ) : (
        !error && <LoadingState />
      )}
    </section>
  );
}

export function CustomerAccess({ slug }: { slug: string }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await apiCall(
        'auth.customerSignup',
        { slug, name: form.get('name'), email: form.get('email'), password: form.get('password') },
        z.object({ token: z.string() }),
      );
      const session = await signIn('credentials', { accessToken: result.token, redirect: false });
      if (session?.error) throw new Error('Please try signing in again.');
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in');
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="mt-14 rounded-xl border p-6">
      <summary className="cursor-pointer font-semibold">
        Want a customer account? Sign in or register
      </summary>
      <p className="my-4 text-sm">
        Use your existing password if you already have a BookWise account. Otherwise, choose a new
        password of at least 10 characters.
      </p>
      <form method="post" onSubmit={submit} className="grid gap-4 sm:grid-cols-3">
        {(['name', 'email', 'password'] as const).map((name) => (
          <label key={name}>
            {name === 'name' ? 'Your name' : name === 'email' ? 'Email' : 'Password'}
            <input
              className={fieldClass}
              required
              name={name}
              type={name === 'name' ? 'text' : name}
              minLength={name === 'password' ? 10 : 1}
              maxLength={name === 'password' ? 128 : 254}
            />
          </label>
        ))}
        <p role="alert" className="text-red-600 sm:col-span-3">
          {error}
        </p>
        <button disabled={pending} className="rounded-lg bg-teal-700 px-5 py-3 text-white">
          {pending ? 'Signing in…' : 'Continue'}
        </button>
      </form>
    </details>
  );
}
function PublicReschedule({
  slug,
  id,
  token,
  appointment,
  saved,
}: {
  slug: string;
  id: string;
  token: string;
  appointment: z.infer<typeof appointmentSchema>;
  saved: (value: z.infer<typeof appointmentSchema>) => void;
}) {
  const [date, setDate] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setSlots([]);
    setError('');
    if (!date) {
      setLoading(false);
      return;
    }
    setLoading(true);
    let active = true;
    void apiCall(
      'availability.publicSlots',
      {
        slug,
        search: {
          serviceId: appointment.serviceId,
          staffProfileId: appointment.staffProfileId,
          from: date,
          to: date,
        },
      },
      z.array(slotSchema),
      undefined,
      true,
    )
      .then((value) => {
        if (active) setSlots(value);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : text.error);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [date, slug, appointment.serviceId, appointment.staffProfileId]);
  async function move(startsAt: string) {
    setPending(true);
    setError('');
    try {
      saved(
        await apiCall(
          'appointment.publicReschedule',
          { slug, id, token, startsAt, staffProfileId: appointment.staffProfileId },
          appointmentSchema,
        ),
      );
      setSlots([]);
      setDate('');
    } catch (err) {
      setError(err instanceof Error ? err.message : text.error);
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="my-6 rounded border p-4">
      <summary className="cursor-pointer font-semibold">Reschedule appointment</summary>
      <label className="mt-4 block">
        New date (business timezone)
        <input
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
          className={fieldClass}
        />
      </label>
      <p className="my-3 text-sm">Times below are shown in your device timezone.</p>
      {loading && <LoadingState label="Finding available times…" />}
      {date && !loading && !error && !slots.length && <p>No times available. Try another date.</p>}
      <div className="flex flex-wrap gap-2">
        {slots.map((slot) => (
          <button
            key={slot.startsAt}
            disabled={pending}
            onClick={() => void move(slot.startsAt)}
            className="rounded border border-teal-600 px-3 py-2"
          >
            {new Date(slot.startsAt).toLocaleTimeString(undefined, {
              hour: '2-digit',
              minute: '2-digit',
              timeZoneName: 'short',
            })}
          </button>
        ))}
      </div>
      <p role="alert" className="mt-3 text-red-600">
        {error}
      </p>
    </details>
  );
}
