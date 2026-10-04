import Link from 'next/link';
import { CalendarDays, Clock, ChartColumn, ShieldCheck } from 'lucide-react';
export default function Home() {
  return (
    <main id="main-content" className="mx-auto max-w-6xl px-5 py-8 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2 text-xl font-bold">
          <CalendarDays aria-hidden="true" />
          BookWise
        </Link>
        <Link href="/login" className="rounded-lg border px-5 py-3 font-semibold">
          Log in
        </Link>
      </header>
      <section className="grid items-center gap-12 py-20 lg:grid-cols-2">
        <div>
          <p className="mb-5 font-semibold text-teal-700 dark:text-teal-300">
            A calmer day starts with a clear calendar
          </p>
          <h1 className="text-4xl font-bold leading-tight sm:text-6xl">
            More time for the work you love.
          </h1>
          <p className="mt-6 text-lg leading-8">
            Turn messages and paper diaries into simple online bookings. Give your customers a time
            that works, keep your team in sync, and see how your business is growing.
          </p>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link
              href="/signup"
              className="rounded-lg bg-teal-700 px-6 py-3 font-semibold text-white"
            >
              Sign up your business
            </Link>
            <Link href="/b/lotus-wellness" className="rounded-lg border px-6 py-3 font-semibold">
              Try the demo booking page
            </Link>
          </div>
          <p className="mt-5 text-sm">For clinics, salons, tutors and independent professionals.</p>
        </div>
        <div className="rounded-3xl border bg-white p-7 shadow-sm dark:bg-slate-900">
          <p className="text-sm font-semibold uppercase tracking-widest">Your day, at a glance</p>
          <h2 className="mb-7 mt-2 text-2xl font-bold">Room to do your best work</h2>
          {[
            ['09:00', 'Consultation', 'Confirmed'],
            ['10:30', 'Follow-up session', 'Completed'],
            ['14:00', 'Wellness assessment', 'Confirmed'],
          ].map(([time, name, status]) => (
            <div
              key={time}
              className="mb-4 flex flex-wrap items-center gap-4 rounded-xl border p-4"
            >
              <time className="font-mono font-bold">{time}</time>
              <div>
                <p className="font-semibold">{name}</p>
                <p className="text-sm text-teal-700 dark:text-teal-300">{status}</p>
              </div>
            </div>
          ))}
          <p className="text-sm">Illustrative schedule · explore the seeded local demo</p>
        </div>
      </section>
      <section aria-label="Built for your business" className="grid gap-6 pb-16 md:grid-cols-3">
        {[
          [
            Clock,
            'Bookings without the back-and-forth',
            'Share one link. Customers choose a service and an available time, with email confirmations and reminders.',
          ],
          [
            ChartColumn,
            'Understand your business',
            'Track appointments, revenue and busy hours. Create invoices and export reports.',
          ],
          [
            ShieldCheck,
            'A workspace for every business',
            'Role-based access keeps calendars and customer information scoped to the right team.',
          ],
        ].map(([Icon, title, description]) => {
          const FeatureIcon = Icon as typeof Clock;
          return (
            <article key={String(title)} className="rounded-2xl border p-6">
              <FeatureIcon aria-hidden="true" className="mb-5" />
              <h2 className="text-xl font-bold">{String(title)}</h2>
              <p className="mt-3 leading-7">{String(description)}</p>
            </article>
          );
        })}
      </section>
      <footer className="border-t py-8 text-sm leading-7">
        BookWise is an open-source, self-contained local demo. Email goes to Mailpit. Subscription
        payments are simulated; no real charges or card details.
      </footer>
    </main>
  );
}
