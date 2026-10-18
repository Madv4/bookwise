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
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  serviceSchema,
  serviceInputSchema,
  staffSchema,
  staffUpdateSchema,
  pageSchema,
  scheduleSchema,
  scheduleInputSchema,
  settingsSchema,
  settingsInputSchema,
  timeOffSchema,
  timeOffInputSchema,
  assignmentSchema,
} from '@bookwise/shared';
import { apiCall } from '@/lib/api';
type Field = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'checkbox' | 'email' | 'color' | 'datetime-local';
  options?: { value: string; label: string }[];
};
const ok = z.object({ ok: z.literal(true) });
const ui = {
  save: 'Save changes',
  saving: 'Saving…',
  saved: 'Changes saved.',
  loading: 'Loading…',
  empty: 'No records yet.',
  next: 'Next page',
  first: 'First page',
  error: 'Could not load records.',
  retry: 'Try again',
  services: 'Services',
  staff: 'Team',
  hours: 'Working hours',
  holidays: 'Time off',
  settings: 'Business settings',
  audit: 'Audit log',
};
const inputClass =
  'mt-2 w-full rounded-lg border border-border bg-transparent p-3 dark:border-border';
const buttonClass = 'bw-button bw-button-primary disabled:opacity-50';
function Editor({
  token,
  procedure,
  schema,
  output,
  fields,
  initial = {},
  extra = {},
  label = ui.save,
}: {
  token: string;
  procedure: string;
  schema: z.ZodType<unknown>;
  output: z.ZodType<unknown>;
  fields: Field[];
  initial?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  label?: string;
}) {
  const client = useQueryClient();
  const form = useForm<Record<string, unknown>>({ defaultValues: initial });
  const mutation = useMutation({
    mutationFn: (data: unknown) => apiCall(procedure, data, output, token),
    onSuccess: () => client.invalidateQueries(),
  });
  function submit(values: Record<string, unknown>) {
    form.clearErrors();
    const result = schema.safeParse({ ...values, ...extra });
    if (!result.success) {
      const firstField = result.error.issues[0]?.path.join('.');
      if (firstField) form.setFocus(firstField);
      for (const issue of result.error.issues)
        form.setError(issue.path.join('.') || 'root', { message: issue.message });
      return;
    }
    mutation.mutate(result.data);
  }
  return (
    <form method="post" onSubmit={form.handleSubmit(submit)} className="grid gap-5 sm:grid-cols-2">
      {fields.map((field) => (
        <label key={field.name} className="block text-sm font-medium">
          {field.label}
          {field.options ? (
            <select className={inputClass} {...form.register(field.name)}>
              {field.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              className={field.type === 'checkbox' ? 'ml-3 h-4 w-4' : inputClass}
              type={field.type ?? 'text'}
              {...form.register(field.name, {
                ...(field.type === 'number' ? { valueAsNumber: true } : {}),
              })}
            />
          )}
          <span role="alert" className="block text-sm text-danger-ink">
            {String(form.formState.errors[field.name]?.message ?? '')}
          </span>
        </label>
      ))}
      <div className="sm:col-span-2">
        <p role="alert" className="mb-3 text-danger-ink">
          {mutation.error?.message ?? String(form.formState.errors.root?.message ?? '')}
        </p>
        <button disabled={mutation.isPending} className={buttonClass}>
          {mutation.isPending ? ui.saving : label}
        </button>
        {mutation.isSuccess && (
          <p role="status" className="mt-3 text-accent">
            {ui.saved}
          </p>
        )}
      </div>
    </form>
  );
}
function RecordList<T extends { id: string }>({
  token,
  procedure,
  schema,
  children,
}: {
  token: string;
  procedure: string;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  children: (item: T) => React.ReactNode;
}) {
  const [cursor, setCursor] = useState<string | undefined>();
  const query = useQuery({
    queryKey: [procedure, cursor],
    queryFn: () =>
      apiCall(
        procedure,
        { limit: 20, ...(cursor ? { cursor } : {}) },
        pageSchema(schema),
        token,
        true,
      ),
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError)
    return (
      <p role="alert">
        {ui.error}{' '}
        <button onClick={() => void query.refetch()} className="underline">
          {ui.retry}
        </button>
      </p>
    );
  return (
    <div>
      {!query.data.items.length && (
        <p className="rounded-lg border border-dashed p-8 text-center">{ui.empty}</p>
      )}
      <div className="divide-y divide-border dark:divide-border">
        {query.data.items.map((item) => (
          <div key={item.id} className="py-5">
            {children(item)}
          </div>
        ))}
      </div>
      <div className="mt-4 flex gap-4">
        {cursor && (
          <button onClick={() => setCursor(undefined)} className="underline">
            {ui.first}
          </button>
        )}
        {query.data.nextCursor && (
          <button onClick={() => setCursor(query.data.nextCursor!)} className="underline">
            {ui.next}
          </button>
        )}
      </div>
    </div>
  );
}
function Action({
  token,
  procedure,
  id,
  label,
}: {
  token: string;
  procedure: string;
  id: string;
  label: string;
}) {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => apiCall(procedure, { id }, ok, token),
    onSuccess: () => client.invalidateQueries(),
  });
  return (
    <span>
      <button
        disabled={mutation.isPending}
        onClick={() => mutation.mutate()}
        className="text-sm text-danger-ink underline"
      >
        {label}
      </button>
      <span role="alert">{mutation.error?.message}</span>
    </span>
  );
}
const serviceFields: Field[] = [
  { name: 'name', label: 'Service name' },
  { name: 'description', label: 'Description' },
  { name: 'durationMinutes', label: 'Duration in minutes', type: 'number' },
  { name: 'priceMinor', label: 'Price in minor units (paise for INR)', type: 'number' },
  { name: 'bufferBeforeMinutes', label: 'Buffer before (minutes)', type: 'number' },
  { name: 'bufferAfterMinutes', label: 'Buffer after (minutes)', type: 'number' },
  { name: 'currency', label: 'Currency code' },
  { name: 'isActive', label: 'Available to book', type: 'checkbox' },
];
function Services({ token }: { token: string }) {
  const [editing, setEditing] = useState<z.infer<typeof serviceSchema> | null>(null);
  const defaults = editing
    ? { ...editing, description: editing.description ?? '' }
    : {
        name: '',
        description: '',
        durationMinutes: 30,
        priceMinor: 50000,
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        currency: 'INR',
        isActive: true,
      };
  const initial = Object.fromEntries(
    serviceFields.map((field) => [field.name, defaults[field.name as keyof typeof defaults]]),
  );
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <section>
        <h2 className="mb-6 text-xl font-bold">{editing ? 'Edit service' : 'Add service'}</h2>
        <Editor
          key={editing?.id ?? 'new'}
          token={token}
          procedure={editing ? 'service.update' : 'service.create'}
          schema={
            editing ? serviceInputSchema.extend({ id: z.string().uuid() }) : serviceInputSchema
          }
          output={serviceSchema}
          fields={serviceFields}
          initial={initial}
          extra={editing ? { id: editing.id } : {}}
        />
        {editing && (
          <button className="mt-4 underline" onClick={() => setEditing(null)}>
            Add another service
          </button>
        )}
      </section>
      <section>
        <h2 className="mb-2 text-xl font-bold">Your services</h2>
        <RecordList token={token} procedure="service.list" schema={serviceSchema}>
          {(item) => (
            <article>
              <h3 className="font-semibold">{item.name}</h3>
              <p className="my-2 text-sm text-muted">
                {item.durationMinutes} minutes ·{' '}
                {new Intl.NumberFormat('en-IN', {
                  style: 'currency',
                  currency: item.currency,
                }).format(item.priceMinor / 100)}
              </p>
              <div className="flex gap-5">
                <button className="text-sm underline" onClick={() => setEditing(item)}>
                  Edit
                </button>
                <Action token={token} procedure="service.archive" id={item.id} label="Archive" />
              </div>
            </article>
          )}
        </RecordList>
      </section>
    </div>
  );
}
function Team({ token }: { token: string }) {
  const [editing, setEditing] = useState<z.infer<typeof staffSchema> | null>(null);
  return (
    <div className="space-y-10">
      <section>
        <h2 className="mb-5 text-xl font-bold">Invite a colleague</h2>
        <Editor
          token={token}
          procedure="auth.invite"
          schema={z.object({ email: z.string().email(), name: z.string().min(1) })}
          output={ok}
          fields={[
            { name: 'name', label: 'Name' },
            { name: 'email', label: 'Email', type: 'email' },
          ]}
          label="Send invitation"
        />
      </section>
      <RecordList token={token} procedure="staff.list" schema={staffSchema}>
        {(item) => (
          <article className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-semibold">{item.displayName}</h3>
              <p className="text-sm">{item.isBookable ? 'Available to book' : 'Not bookable'}</p>
            </div>
            <div className="flex gap-4">
              <button className="underline" onClick={() => setEditing(item)}>
                Edit
              </button>
              <Action token={token} procedure="staff.deactivate" id={item.id} label="Deactivate" />
            </div>
          </article>
        )}
      </RecordList>
      {editing && (
        <section>
          <h2 className="mb-5 text-xl font-bold">Edit {editing.displayName}</h2>
          <Editor
            key={editing.id}
            token={token}
            procedure="staff.update"
            schema={staffUpdateSchema}
            output={staffSchema}
            initial={{
              displayName: editing.displayName,
              bio: editing.bio ?? '',
              color: editing.color,
              isBookable: editing.isBookable,
              canEditOwnHours: editing.canEditOwnHours,
            }}
            extra={{ id: editing.id }}
            fields={[
              { name: 'displayName', label: 'Display name' },
              { name: 'bio', label: 'About' },
              { name: 'color', label: 'Calendar color', type: 'color' },
              { name: 'isBookable', label: 'Bookable', type: 'checkbox' },
              { name: 'canEditOwnHours', label: 'May edit own hours', type: 'checkbox' },
            ]}
          />
        </section>
      )}
      <Assignments token={token} />
    </div>
  );
}
function Assignments({ token }: { token: string }) {
  const staff = useQuery({
    queryKey: ['staff.list', 'options'],
    queryFn: () => apiCall('staff.list', { limit: 100 }, pageSchema(staffSchema), token, true),
  });
  const services = useQuery({
    queryKey: ['service.list', 'options'],
    queryFn: () => apiCall('service.list', { limit: 100 }, pageSchema(serviceSchema), token, true),
  });
  if (staff.isPending || services.isPending) return <LoadingState />;
  if (staff.isError || services.isError) return <p role="alert">{ui.error}</p>;
  if (!staff.data.items.length || !services.data.items.length)
    return <p>Add a service and staff member before assigning services.</p>;
  return (
    <section>
      <h2 className="mb-5 text-xl font-bold">Assign a service</h2>
      <Editor
        token={token}
        procedure="staff.assignService"
        schema={assignmentSchema}
        output={ok}
        initial={{ staffProfileId: staff.data.items[0]!.id, serviceId: services.data.items[0]!.id }}
        extra={{ priceOverrideMinor: null, durationOverrideMinutes: null }}
        fields={[
          {
            name: 'staffProfileId',
            label: 'Staff member',
            options: staff.data.items.map((item) => ({ value: item.id, label: item.displayName })),
          },
          {
            name: 'serviceId',
            label: 'Service',
            options: services.data.items.map((item) => ({ value: item.id, label: item.name })),
          },
        ]}
      />
    </section>
  );
}
function Hours({ token }: { token: string }) {
  const staff = useQuery({
    queryKey: ['staff.list', 'options'],
    queryFn: () => apiCall('staff.list', { limit: 100 }, pageSchema(staffSchema), token, true),
  });
  const [selected, setSelected] = useState('');
  if (staff.isPending) return <LoadingState />;
  if (staff.isError) return <p role="alert">{ui.error}</p>;
  const id = selected || staff.data.items[0]?.id;
  return (
    <section>
      <label>
        Staff member
        <select
          value={id ?? ''}
          className={inputClass}
          onChange={(event) => setSelected(event.target.value)}
        >
          {staff.data.items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.displayName}
            </option>
          ))}
        </select>
      </label>
      {id && <ScheduleEditor key={id} token={token} id={id} />}
    </section>
  );
}
function ScheduleEditor({ token, id }: { token: string; id: string }) {
  const query = useQuery({
    queryKey: ['availability.schedule', id],
    queryFn: () =>
      apiCall('availability.schedule', { staffProfileId: id }, scheduleSchema, token, true),
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <p role="alert">{ui.error}</p>;
  return <ScheduleRows key={query.dataUpdatedAt} token={token} id={id} initial={query.data} />;
}
function ScheduleRows({
  token,
  id,
  initial,
}: {
  token: string;
  id: string;
  initial: z.infer<typeof scheduleSchema>;
}) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState('');
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (input: z.infer<typeof scheduleInputSchema>) =>
      apiCall('availability.saveSchedule', input, ok, token),
    onSuccess: () => client.invalidateQueries({ queryKey: ['availability.schedule', id] }),
  });
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = scheduleInputSchema.safeParse({ ...data, staffProfileId: id });
    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => issue.message).join('. '));
      return;
    }
    setError('');
    mutation.mutate(parsed.data);
  }
  return (
    <form method="post" onSubmit={submit} className="mt-8 space-y-8">
      <p className="text-sm text-muted">
        Times use the business timezone. Add separate rows for split shifts.
      </p>
      {(['hours', 'breaks'] as const).map((kind) => (
        <fieldset key={kind}>
          <legend className="mb-3 text-xl font-semibold">
            {kind === 'hours' ? 'Working shifts' : 'Breaks'}
          </legend>
          {data[kind].map((row, index) => (
            <div key={index} className="mb-3 flex flex-wrap gap-3">
              <label>
                <span className="sr-only">Weekday</span>
                <select
                  className="rounded border p-2"
                  value={row.weekday}
                  onChange={(event) =>
                    setData((previous) => ({
                      ...previous,
                      [kind]: previous[kind].map((value, position) =>
                        position === index
                          ? { ...value, weekday: Number(event.target.value) }
                          : value,
                      ),
                    }))
                  }
                >
                  {[
                    'Sunday',
                    'Monday',
                    'Tuesday',
                    'Wednesday',
                    'Thursday',
                    'Friday',
                    'Saturday',
                  ].map((day, weekday) => (
                    <option key={day} value={weekday}>
                      {day}
                    </option>
                  ))}
                </select>
              </label>
              {(['startTime', 'endTime'] as const).map((field) => (
                <label key={field}>
                  <span className="sr-only">{field === 'startTime' ? 'Start' : 'End'}</span>
                  <input
                    type="time"
                    required
                    className="rounded border p-2"
                    value={row[field]}
                    onChange={(event) =>
                      setData((previous) => ({
                        ...previous,
                        [kind]: previous[kind].map((value, position) =>
                          position === index ? { ...value, [field]: event.target.value } : value,
                        ),
                      }))
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                className="text-danger-ink underline"
                onClick={() =>
                  setData((previous) => ({
                    ...previous,
                    [kind]: previous[kind].filter((_row, position) => position !== index),
                  }))
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="underline"
            onClick={() =>
              setData((previous) => ({
                ...previous,
                [kind]: [...previous[kind], { weekday: 1, startTime: '09:00', endTime: '10:00' }],
              }))
            }
          >
            Add {kind === 'hours' ? 'shift' : 'break'}
          </button>
        </fieldset>
      ))}
      <p role="alert" className="text-danger-ink">
        {error || mutation.error?.message}
      </p>
      <button disabled={mutation.isPending} className={buttonClass}>
        {mutation.isPending ? ui.saving : ui.save}
      </button>
    </form>
  );
}
function Holidays({ token }: { token: string }) {
  const formSchema = z
    .object({ startsAt: z.string().min(1), endsAt: z.string().min(1), reason: z.string().max(500) })
    .transform((data) => ({
      ...data,
      staffProfileId: null,
      startsAt: new Date(data.startsAt).toISOString(),
      endsAt: new Date(data.endsAt).toISOString(),
    }))
    .pipe(timeOffInputSchema);
  return (
    <div className="space-y-10">
      <p>
        Block business-wide time off. Enter times in your device timezone (
        {Intl.DateTimeFormat().resolvedOptions().timeZone}).
      </p>
      <Editor
        token={token}
        procedure="availability.addTimeOff"
        schema={formSchema}
        output={timeOffSchema}
        fields={[
          { name: 'startsAt', label: 'From', type: 'datetime-local' },
          { name: 'endsAt', label: 'Until', type: 'datetime-local' },
          { name: 'reason', label: 'Reason' },
        ]}
      />
      <RecordList token={token} procedure="availability.timeOff" schema={timeOffSchema}>
        {(item) => (
          <article>
            <h3 className="font-semibold">{item.reason || 'Time off'}</h3>
            <p className="my-2 text-sm">
              {item.startsAt.toLocaleString()} – {item.endsAt.toLocaleString()}
            </p>
            <Action
              token={token}
              procedure="availability.removeTimeOff"
              id={item.id}
              label="Remove time off"
            />
          </article>
        )}
      </RecordList>
    </div>
  );
}
function Settings({ token }: { token: string }) {
  const query = useQuery({
    queryKey: ['tenant.settings'],
    queryFn: () => apiCall('tenant.settings', {}, settingsSchema, token, true),
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <p role="alert">{ui.error}</p>;
  const fields: Field[] = [
    { name: 'name', label: 'Business name' },
    { name: 'timezone', label: 'IANA timezone' },
    { name: 'currency', label: 'Currency code' },
    { name: 'address', label: 'Address' },
    { name: 'phone', label: 'Phone' },
    { name: 'bookingLeadTimeMinutes', label: 'Booking notice (minutes)', type: 'number' },
    { name: 'maxAdvanceBookingDays', label: 'Book ahead (days)', type: 'number' },
    { name: 'cancellationWindowHours', label: 'Cancellation notice (hours)', type: 'number' },
    { name: 'slotIntervalMinutes', label: 'Slot interval (minutes)', type: 'number' },
    { name: 'autoConfirm', label: 'Confirm bookings automatically', type: 'checkbox' },
    { name: 'autoInvoiceOnComplete', label: 'Invoice completed appointments', type: 'checkbox' },
  ];
  const initial = Object.fromEntries(
    fields.map((field) => [field.name, query.data[field.name as keyof typeof query.data] ?? '']),
  );
  return (
    <Editor
      key={query.dataUpdatedAt}
      token={token}
      procedure="tenant.updateSettings"
      schema={settingsInputSchema}
      output={settingsSchema}
      fields={fields}
      initial={initial}
    />
  );
}
function Workspace({ token }: { token: string }) {
  const [tab, setTab] =
    useState<
      keyof Pick<typeof ui, 'services' | 'staff' | 'hours' | 'holidays' | 'settings' | 'audit'>
    >('services');
  return (
    <section>
      <div className="mb-7">
        <h1>Business setup</h1>
        <p className="mt-2 text-sm text-muted">Configure your services, team and availability.</p>
      </div>
      <nav aria-label="Setup sections" className="bw-tabs my-7 flex flex-wrap gap-2">
        {(['services', 'staff', 'hours', 'holidays', 'settings', 'audit'] as const).map((item) => (
          <button
            key={item}
            onClick={() => setTab(item)}
            aria-current={tab === item ? 'page' : undefined}
            className={
              tab === item
                ? 'rounded-lg border border-accent bg-accent-soft px-4 py-2.5 font-semibold text-accent-ink'
                : 'rounded-lg px-4 py-2.5 hover:bg-accent-soft'
            }
          >
            {ui[item]}
          </button>
        ))}
      </nav>
      <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm dark:border-border dark:bg-surface">
        {tab === 'services' && <Services token={token} />}
        {tab === 'staff' && <Team token={token} />}
        {tab === 'hours' && <Hours token={token} />}
        {tab === 'holidays' && <Holidays token={token} />}
        {tab === 'settings' && <Settings token={token} />}
        {tab === 'audit' && (
          <RecordList
            token={token}
            procedure="tenant.audit"
            schema={z.object({
              id: z.string(),
              action: z.string(),
              entityType: z.string(),
              createdAt: z.date(),
            })}
          >
            {(item) => (
              <p>
                <strong>{item.action}</strong> · {item.entityType} ·{' '}
                {item.createdAt.toLocaleString()}
              </p>
            )}
          </RecordList>
        )}
      </div>
    </section>
  );
}
export function SetupWorkspace({ token }: { token: string }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 15000, retry: 1 } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <Workspace token={token} />
    </QueryClientProvider>
  );
}
