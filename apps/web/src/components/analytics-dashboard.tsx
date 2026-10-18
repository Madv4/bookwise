'use client';
import { LoadingState } from '@/components/loading-state';
import { useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  BarChart,
  Bar,
  CartesianGrid,
} from 'recharts';
import {
  analyticsReportSchema,
  reportFilterSchema,
  reportPreset,
  pageSchema,
  serviceSchema,
  staffSchema,
  statusSchema,
  type ReportFilter,
} from '@bookwise/shared';
import { apiCall, downloadReport } from '@/lib/api';
import { reportText as t } from './analytics-copy';
import { PageHeader } from '@/components/ui';

export function AnalyticsDashboard(props: { token: string; timezone: string; currency: string }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Dashboard {...props} />
    </QueryClientProvider>
  );
}
function Dashboard({
  token,
  timezone,
  currency,
}: {
  token: string;
  timezone: string;
  currency: string;
}) {
  const [filter, setFilter] = useState<ReportFilter>(() => ({
    ...reportPreset('30d', timezone),
    currency,
  }));
  const [draft, setDraft] = useState(filter);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const report = useQuery({
    queryKey: ['analytics', token, filter],
    queryFn: () => apiCall('analytics.report', filter, analyticsReportSchema, token, true),
    refetchInterval: 300000,
  });
  const services = useInfiniteQuery({
    queryKey: ['report-services', token],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiCall(
        'service.list',
        { limit: 100, ...(pageParam ? { cursor: pageParam } : {}) },
        pageSchema(serviceSchema),
        token,
        true,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const staff = useInfiniteQuery({
    queryKey: ['report-staff', token],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiCall(
        'staff.list',
        { limit: 100, ...(pageParam ? { cursor: pageParam } : {}) },
        pageSchema(staffSchema),
        token,
        true,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const field = (key: keyof ReportFilter, value: string) =>
    setDraft((previous) => {
      const next = { ...previous };
      if (value || key === 'from' || key === 'to') Object.assign(next, { [key]: value });
      else delete next[key];
      return next;
    });
  const inputClass =
    'mt-1 block w-full rounded border border-border bg-transparent p-2 dark:border-border';
  const money = (minor: number) =>
    new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: report.data?.currency ?? currency,
    }).format(minor / 100);
  async function download(kind: 'appointments.csv' | 'revenue.csv' | 'revenue.pdf') {
    setDownloading(true);
    setError('');
    try {
      await downloadReport(kind, filter, token);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.unavailable);
    } finally {
      setDownloading(false);
    }
  }
  const data = report.data;
  const revenue =
    data?.current.revenueByDay.map((day, index) => ({
      date: day.date,
      current: day.revenueMinor / 100,
      previous: (data.previous.revenueByDay[index]?.revenueMinor ?? 0) / 100,
    })) ?? [];
  const kpis: {
    label: string;
    value: string;
    previous: string;
    currentRaw: number;
    previousRaw: number;
  }[] = data
    ? [
        {
          label: t.revenue,
          value: money(data.current.kpis.revenueMinor),
          previous: money(data.previous.kpis.revenueMinor),
          currentRaw: data.current.kpis.revenueMinor,
          previousRaw: data.previous.kpis.revenueMinor,
        },
        {
          label: t.appointments,
          value: String(data.current.kpis.appointments),
          previous: String(data.previous.kpis.appointments),
          currentRaw: data.current.kpis.appointments,
          previousRaw: data.previous.kpis.appointments,
        },
        {
          label: t.completion,
          value: `${data.current.kpis.completionRate.toFixed(1)}%`,
          previous: `${data.previous.kpis.completionRate.toFixed(1)}%`,
          currentRaw: data.current.kpis.completionRate,
          previousRaw: data.previous.kpis.completionRate,
        },
        {
          label: t.noShow,
          value: `${data.current.kpis.noShowRate.toFixed(1)}%`,
          previous: `${data.previous.kpis.noShowRate.toFixed(1)}%`,
          currentRaw: data.current.kpis.noShowRate,
          previousRaw: data.previous.kpis.noShowRate,
        },
        {
          label: t.newCustomers,
          value: String(data.current.kpis.newCustomers),
          previous: String(data.previous.kpis.newCustomers),
          currentRaw: data.current.kpis.newCustomers,
          previousRaw: data.previous.kpis.newCustomers,
        },
        {
          label: t.returning,
          value: String(data.current.kpis.returningCustomers),
          previous: String(data.previous.kpis.returningCustomers),
          currentRaw: data.current.kpis.returningCustomers,
          previousRaw: data.previous.kpis.returningCustomers,
        },
        {
          label: t.average,
          value: money(data.current.kpis.averageBookingValueMinor),
          previous: money(data.previous.kpis.averageBookingValueMinor),
          currentRaw: data.current.kpis.averageBookingValueMinor,
          previousRaw: data.previous.kpis.averageBookingValueMinor,
        },
      ]
    : [];
  return (
    <section className="space-y-6">
      <PageHeader title={t.title} description={`${t.subtitle} · ${timezone}`} />
      <form
        method="post"
        className="space-y-4 rounded-xl border border-border bg-surface p-5"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = reportFilterSchema.safeParse(draft);
          if (!parsed.success)
            setError(parsed.error.issues.map((issue) => issue.message).join('. '));
          else {
            setError('');
            setFilter(parsed.data);
          }
        }}
      >
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['today', t.today],
              ['7d', t.week],
              ['30d', t.month30],
              ['month', t.month],
            ] as const
          ).map(([key, label]) => (
            <button
              type="button"
              className="rounded border px-3 py-1"
              key={key}
              onClick={() =>
                setDraft((previous) => ({ ...previous, ...reportPreset(key, timezone) }))
              }
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label>
            {t.from}
            <input
              required
              type="date"
              value={draft.from}
              className={inputClass}
              onChange={(event) => field('from', event.target.value)}
            />
          </label>
          <label>
            {t.to}
            <input
              required
              type="date"
              value={draft.to}
              className={inputClass}
              onChange={(event) => field('to', event.target.value)}
            />
          </label>
          <label>
            {t.currency}
            <input
              required
              minLength={3}
              maxLength={3}
              pattern="[A-Z]{3}"
              value={draft.currency ?? currency}
              className={inputClass}
              onChange={(event) => field('currency', event.target.value.toUpperCase())}
            />
          </label>
          <div>
            <label>
              {t.service}
              <select
                value={draft.serviceId ?? ''}
                className={inputClass}
                onChange={(event) => field('serviceId', event.target.value)}
              >
                <option value="">{t.all}</option>
                {services.data?.pages
                  .flatMap((page) => page.items)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
              </select>
            </label>
            {services.hasNextPage && (
              <button
                type="button"
                className="underline"
                onClick={() => void services.fetchNextPage()}
              >
                {t.more}
              </button>
            )}
          </div>
          <div>
            <label>
              {t.staff}
              <select
                value={draft.staffProfileId ?? ''}
                className={inputClass}
                onChange={(event) => field('staffProfileId', event.target.value)}
              >
                <option value="">{t.all}</option>
                {staff.data?.pages
                  .flatMap((page) => page.items)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.displayName}
                    </option>
                  ))}
              </select>
            </label>
            {staff.hasNextPage && (
              <button
                type="button"
                className="underline"
                onClick={() => void staff.fetchNextPage()}
              >
                {t.more}
              </button>
            )}
          </div>
          <label>
            {t.status}
            <select
              value={draft.status ?? ''}
              className={inputClass}
              onChange={(event) => field('status', event.target.value)}
            >
              <option value="">{t.all}</option>
              {statusSchema.options.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="bw-button bw-button-primary" type="submit">
          {t.apply}
        </button>
      </form>
      {(error || report.error || services.error || staff.error) && (
        <p role="alert" className="rounded border border-danger p-4 text-danger-ink">
          {error || report.error?.message || services.error?.message || staff.error?.message}{' '}
          <button
            className="underline"
            onClick={() => {
              setError('');
              void report.refetch();
              void services.refetch();
              void staff.refetch();
            }}
          >
            {t.retry}
          </button>
        </p>
      )}
      {report.isFetching && <LoadingState />}
      {data?.advancedEnabled === false && (
        <p className="rounded border bg-warning-soft text-warning-ink p-4">
          Your FREE plan includes basic analytics. Upgrade to PRO in Billing for busiest hours, top
          services, staff utilization and exports.
        </p>
      )}
      {data && (
        <>
          <p>
            {data.current.from} — {data.current.to} · {t.previous}: {data.previous.from} —{' '}
            {data.previous.to} · {data.currency}
          </p>
          {!data.current.kpis.appointments && !data.current.kpis.revenueMinor && (
            <p className="rounded border p-6">{t.empty}</p>
          )}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {kpis.map(({ label, value, previous, currentRaw, previousRaw }) => {
              const delta =
                previousRaw === 0
                  ? currentRaw > 0
                    ? '+New'
                    : '0%'
                  : `${currentRaw - previousRaw > 0 ? '+' : ''}${(((currentRaw - previousRaw) / Math.abs(previousRaw)) * 100).toFixed(0)}%`;
              return (
                <article key={label} className="rounded-xl border border-border bg-surface p-5">
                  <h2 className="text-sm text-muted">{label}</h2>
                  <p className="analytics-kpi-value">{value}</p>
                  <p className="mt-3 flex items-center gap-2 text-xs text-muted">
                    <span className="bw-status bw-status-neutral">{delta}</span>
                    {t.previous}: {previous}
                  </p>
                </article>
              );
            })}
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Chart title={`${t.revenueChart} (${data.currency})`}>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={revenue} accessibilityLayer>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Line
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="current"
                    name={t.current}
                    stroke="var(--chart-1)"
                    dot={false}
                  />
                  <Line
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="previous"
                    name={t.compare}
                    stroke="var(--chart-3)"
                    strokeDasharray="4 4"
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
              <details>
                <summary>{t.raw}</summary>
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th>{t.date}</th>
                      <th>{t.current}</th>
                      <th>{t.previous}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {revenue.map((row) => (
                      <tr key={row.date}>
                        <td>{row.date}</td>
                        <td>{money(row.current * 100)}</td>
                        <td>{money(row.previous * 100)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </Chart>
            <Chart title={t.statusChart}>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={data.current.byStatus} accessibilityLayer>
                  <XAxis dataKey="status" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar
                    isAnimationActive={false}
                    dataKey="count"
                    name={t.count}
                    fill="var(--chart-1)"
                  />
                </BarChart>
              </ResponsiveContainer>
              <p className="text-sm">
                {data.current.byStatus.map((row) => `${row.status}: ${row.count}`).join(' · ')}
              </p>
            </Chart>
            <Chart title={t.topServices}>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={data.current.topServices} accessibilityLayer layout="vertical">
                  <XAxis type="number" allowDecimals={false} />
                  <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar
                    isAnimationActive={false}
                    dataKey="count"
                    name={t.count}
                    fill="var(--chart-1)"
                  />
                </BarChart>
              </ResponsiveContainer>
              <p className="text-sm">
                {data.current.topServices.map((row) => `${row.name}: ${row.count}`).join(' · ')}
              </p>
            </Chart>
            <Chart title={t.utilization}>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={data.current.utilization} accessibilityLayer>
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis domain={[0, 100]} unit="%" />
                  <Tooltip />
                  <Bar
                    isAnimationActive={false}
                    dataKey="percent"
                    name={t.utilization}
                    fill="var(--chart-3)"
                  />
                </BarChart>
              </ResponsiveContainer>
              <details>
                <summary>{t.raw}</summary>
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th>{t.staff}</th>
                      <th>{t.booked}</th>
                      <th>{t.available}</th>
                      <th>%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.current.utilization.map((row) => (
                      <tr key={row.id}>
                        <td>{row.name}</td>
                        <td>{row.bookedMinutes}</td>
                        <td>{row.availableMinutes}</td>
                        <td>{row.percent?.toFixed(1) ?? t.na}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </Chart>
          </div>
          <Chart title={`${t.heatmap} · ${timezone}`}>
            <div className="overflow-x-auto">
              <table className="w-full bg-surface text-center text-xs text-foreground">
                <thead>
                  <tr>
                    <th>{t.hour}</th>
                    {Array.from({ length: 24 }, (_, hour) => (
                      <th key={hour}>{hour}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.weekdays.map((day, weekday) => (
                    <tr key={day}>
                      <th className="p-2">{day}</th>
                      {data.current.heatmap
                        .filter((cell) => cell.weekday === weekday)
                        .map((cell) => (
                          <td
                            key={cell.hour}
                            title={`${day} ${cell.hour}:00 — ${cell.count}`}
                            className="min-w-7 border border-border p-1 text-foreground"
                            style={{
                              backgroundColor: `color-mix(in srgb, var(--accent) ${Math.round(8 + Math.min(1, cell.count / Math.max(1, ...data.current.heatmap.map((value) => value.count))) * 62)}%, var(--accent-soft))`,
                            }}
                          >
                            {cell.count}
                          </td>
                        ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Chart>
          <div className="flex flex-wrap gap-3">
            {(
              [
                ['appointments.csv', t.exportAppointments],
                ['revenue.csv', t.exportRevenue],
                ['revenue.pdf', t.exportPdf],
              ] as const
            ).map(([kind, label]) => (
              <button
                className="rounded border px-4 py-2 disabled:opacity-50"
                disabled={downloading || report.isFetching}
                key={kind}
                onClick={() => void download(kind)}
              >
                {label}
              </button>
            ))}
            {downloading && <span role="status">{t.exporting}</span>}
          </div>
          <div className="space-y-2 text-sm text-muted dark:text-muted">
            <p>{t.notes}</p>
            <p>{t.customersNote}</p>
            <p>{t.capacityNote}</p>
            <p>{t.exportNote}</p>
          </div>
        </>
      )}
    </section>
  );
}
function Chart({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border p-5">
      <h2 className="mb-5 font-semibold">{title}</h2>
      {children}
    </section>
  );
}
