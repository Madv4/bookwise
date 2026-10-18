'use client';
import { LoadingState } from '@/components/loading-state';
import { useEffect, useRef, useState } from 'react';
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
import { CalendarDays } from 'lucide-react';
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
const fieldClass = 'bw-field mt-2';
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
  const [step, setStep] = useState(0);
  const [details, setDetails] = useState({ name: '', email: '', phone: '', notes: '' });
  const stepTitleRef = useRef<HTMLHeadingElement>(null);
  const [key] = useState(() => crypto.randomUUID());
  const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const chosenService = services.find((service) => service.id === serviceId);
  useEffect(() => {
    if (step > 0) stepTitleRef.current?.focus();
  }, [step]);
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
  function validatedBooking() {
    if (!selected) {
      setStep(2);
      return null;
    }
    const parsed = bookingInputSchema.safeParse({
      serviceId,
      staffProfileId: staffId,
      startsAt: selected.startsAt,
      idempotencyKey: key,
      guestName: details.name,
      guestEmail: details.email,
      guestPhone: details.phone || undefined,
      notes: details.notes || undefined,
    });
    if (!parsed.success) {
      const errors = Object.fromEntries(
        parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
      );
      setFieldErrors(errors);
      setStep(3);
      const first = parsed.error.issues[0]?.path[0];
      const names: Record<string, string> = {
        guestName: 'name',
        guestEmail: 'email',
        guestPhone: 'phone',
        notes: 'notes',
      };
      requestAnimationFrame(() => {
        const control = document.getElementsByName(names[String(first)] ?? 'name')[0];
        if (control instanceof HTMLElement) control.focus();
      });
      return null;
    }
    setFieldErrors({});
    return parsed.data;
  }
  function nextStep() {
    if (step === 3) {
      if (validatedBooking()) setStep(4);
      return;
    }
    setStep((current) => current + 1);
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step !== 4) {
      nextStep();
      return;
    }
    const booking = validatedBooking();
    if (!booking) return;
    setPending(true);
    setError('');
    setBookingError('');
    try {
      setResult(
        await apiCall(
          accessToken ? 'appointment.book' : 'appointment.publicBook',
          accessToken ? booking : { slug, booking },
          bookingResultSchema,
          accessToken,
        ),
      );
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : text.error);
      setRefresh((previous) => previous + 1);
      setStep(2);
    } finally {
      setPending(false);
    }
  }
  if (result)
    return (
      <section className="bw-card bg-accent-soft p-7 sm:p-10">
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
          className="bw-button bw-button-primary mt-1"
        >
          {text.manage}
        </a>
      </section>
    );
  return (
    <section className="public-booking">
      <div className="mb-7 flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl border border-border bg-surface text-accent">
          <CalendarDays aria-hidden="true" size={21} strokeWidth={2} />
        </span>
        <div>
          <p className="text-base font-semibold tracking-tight">{business.name}</p>
          {business.address && <p className="mt-0.5 text-sm text-muted">{business.address}</p>}
        </div>
      </div>
      <h1 className="public-booking-title max-w-xl leading-tight tracking-tight">{text.heading}</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-muted">
        Business timezone: {business.timezone}. Available dates use the business timezone;
        appointment times below use {viewerZone}.
      </p>
      <ol className="booking-step-list" aria-label="Booking progress">
        {['Service', 'Staff', 'Date & time', 'Details', 'Confirm'].map((label, index) => (
          <li
            key={label}
            className="booking-step"
            aria-current={index === step ? 'step' : undefined}
            data-complete={index < step}
          >
            <span className="booking-step-number" aria-hidden="true">
              {index + 1}
            </span>
            <span>{label}</span>
          </li>
        ))}
      </ol>
      <div className="booking-flow bw-card p-6 sm:p-8">
        {(bookingError || error) && (
          <p role="alert" className="bw-error mb-6">
            {bookingError || error}
          </p>
        )}
        {step < 3 && (
          <div className="space-y-6">
            {step === 0 && (
              <>
                <h2 ref={stepTitleRef} tabIndex={-1} className="text-lg font-semibold">
                  Choose a service
                </h2>
                {servicesLoading && <LoadingState label="Loading services…" />}
                {!servicesLoading && !error && !services.length && (
                  <p role="status">
                    This business has no bookable services yet. Please check back soon.
                  </p>
                )}
                <label className="bw-label">
                  {text.service}
                  <select
                    className={fieldClass}
                    value={serviceId}
                    onChange={(event) => {
                      setServiceId(event.target.value);
                      setSelected(null);
                    }}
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
                  <button
                    type="button"
                    className="bw-button bw-button-ghost"
                    onClick={() => void loadServices(cursor)}
                  >
                    {text.more}
                  </button>
                )}
              </>
            )}
            {step === 1 && (
              <>
                <h2 ref={stepTitleRef} tabIndex={-1} className="text-lg font-semibold">
                  Choose your professional
                </h2>
                <p className="text-sm text-muted">
                  Choose a team member or let us find the next available time.
                </p>
                <label className="bw-label">
                  {text.staff}
                  <select
                    className={fieldClass}
                    value={staffId}
                    onChange={(event) => {
                      setStaffId(event.target.value);
                      setSelected(null);
                    }}
                  >
                    <option value="ANY">{text.any}</option>
                    {staff.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.displayName}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {step === 2 && (
              <>
                <h2 ref={stepTitleRef} tabIndex={-1} className="text-lg font-semibold">
                  Choose a date and time
                </h2>
                <label className="bw-label">
                  {text.date}
                  <input
                    type="date"
                    required
                    className={fieldClass}
                    value={date}
                    onChange={(event) => {
                      setDate(event.target.value);
                      setSelected(null);
                    }}
                  />
                </label>
                {loading ? (
                  <LoadingState />
                ) : (
                  <fieldset>
                    <legend className="mb-3 font-semibold">Available times</legend>
                    {!slots.length && serviceId && date && <p>{text.noSlots}</p>}
                    <div className="booking-slot-grid flex flex-wrap gap-2">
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
                          className={`bw-button ${selected?.startsAt === slot.startsAt ? 'border-accent bg-accent-soft text-accent-ink' : ''}`}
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
              </>
            )}
          </div>
        )}
        {step >= 3 && (
          <form method="post" onSubmit={submit}>
            <h2 ref={stepTitleRef} tabIndex={-1} className="mb-6 text-lg font-semibold">
              {step === 3 ? text.details : 'Review your booking'}
            </h2>
            {step === 3 && (
              <div className="space-y-5">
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
                  <label key={field.name} className="bw-label">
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
                      value={details[field.name as keyof typeof details]}
                      onChange={(event) =>
                        setDetails((current) => ({ ...current, [field.name]: event.target.value }))
                      }
                    />
                    <span
                      id={'booking-' + field.name + '-error'}
                      role="alert"
                      className="block text-danger-ink"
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
              </div>
            )}
            {step === 4 && (
              <>
                <dl className="booking-review">
                  <div>
                    <dt>Service</dt>
                    <dd>
                      {chosenService?.name} ·{' '}
                      {chosenService &&
                        new Intl.NumberFormat('en-IN', {
                          style: 'currency',
                          currency: chosenService.currency,
                        }).format(chosenService.priceMinor / 100)}
                    </dd>
                  </div>
                  <div>
                    <dt>Professional</dt>
                    <dd>
                      {staffId === 'ANY'
                        ? text.any
                        : staff.find((person) => person.id === staffId)?.displayName}
                    </dd>
                  </div>
                  <div>
                    <dt>Date and time</dt>
                    <dd>
                      {selected &&
                        new Date(selected.startsAt).toLocaleString(undefined, {
                          dateStyle: 'full',
                          timeStyle: 'short',
                        })}{' '}
                      · {viewerZone}
                    </dd>
                  </div>
                  <div>
                    <dt>Name</dt>
                    <dd>{details.name}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{details.email}</dd>
                  </div>
                  {details.phone && (
                    <div>
                      <dt>Phone</dt>
                      <dd>{details.phone}</dd>
                    </div>
                  )}
                  {details.notes && (
                    <div>
                      <dt>Notes</dt>
                      <dd>{details.notes}</dd>
                    </div>
                  )}
                </dl>
                <p className="mt-5 text-sm text-muted">
                  Your booking is confirmed only after you select Confirm booking.
                </p>
                <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    className="bw-button bw-button-secondary"
                    onClick={() => setStep(3)}
                  >
                    Back
                  </button>
                  <button disabled={pending} className="bw-button bw-button-primary">
                    {pending ? text.pending : text.confirm}
                  </button>
                </div>
              </>
            )}
          </form>
        )}
        {step < 4 && (
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
            {step > 0 && (
              <button
                type="button"
                className="bw-button bw-button-secondary"
                onClick={() => setStep((current) => current - 1)}
              >
                Back
              </button>
            )}
            <button
              type="button"
              className="bw-button bw-button-primary ml-auto"
              disabled={(step === 0 && !serviceId) || (step === 2 && (!selected || loading))}
              onClick={nextStep}
            >
              {
                [
                  'Continue to staff',
                  'Continue to date and time',
                  'Continue to details',
                  'Review booking',
                ][step]
              }
            </button>
          </div>
        )}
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
    <section className="space-y-5">
      <div>
        <p className="mb-2 text-sm font-medium text-accent">BookWise customer portal</p>
        <h1>Your appointment</h1>
        <p className="mt-2 text-sm text-muted">
          Review your visit or make a change using your private booking link.
        </p>
      </div>
      {error && (
        <p role="alert" className="bw-error">
          {error}
        </p>
      )}
      {appointment ? (
        <>
          <article className="bw-card p-5 sm:p-6">
            <p className="text-lg font-semibold">{appointment.startsAt.toLocaleString()}</p>
            <p className="mt-3 text-sm text-muted">Appointment status</p>
            <span
              className={`bw-status mt-1 ${appointment.status === 'COMPLETED' || appointment.status === 'CONFIRMED' ? 'bw-status-success' : appointment.status === 'CANCELLED' || appointment.status === 'NO_SHOW' ? 'bw-status-danger' : 'bw-status-warning'}`}
            >
              {appointment.status}
            </span>
          </article>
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
                  className="mt-5 rounded border border-danger px-5 py-3 text-danger-ink"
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
    <details className="bw-card mt-12 p-5 sm:p-6">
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
        <p role="alert" className="text-danger-ink sm:col-span-3">
          {error}
        </p>
        <button disabled={pending} className="rounded-lg bg-accent px-5 py-3 text-on-accent">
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
    <details className="bw-card my-6 p-4 sm:p-5">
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
            className="rounded border border-accent px-3 py-2"
          >
            {new Date(slot.startsAt).toLocaleTimeString(undefined, {
              hour: '2-digit',
              minute: '2-digit',
              timeZoneName: 'short',
            })}
          </button>
        ))}
      </div>
      <p role="alert" className="mt-3 text-danger-ink">
        {error}
      </p>
    </details>
  );
}
