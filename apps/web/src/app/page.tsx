import Link from 'next/link';
import { CalendarDays, Clock3, ChartNoAxesCombined, ShieldCheck } from 'lucide-react';

const features = [
  {
    icon: Clock3,
    title: 'Bookings without the back-and-forth',
    description:
      'Share one link. Customers choose a service and time while confirmations and reminders stay in sync.',
  },
  {
    icon: ChartNoAxesCombined,
    title: 'A clearer view of your business',
    description:
      'See appointments, revenue and busy hours together, then create invoices and export reports.',
  },
  {
    icon: ShieldCheck,
    title: 'A workspace for your team',
    description:
      'Keep calendars and customer information private with roles made for owners and staff.',
  },
];

export default function Home() {
  return (
    <main id="main-content" className="mx-auto max-w-6xl px-6 sm:px-8">
      <header className="flex h-20 items-center gap-3 border-b border-border">
        <span className="grid size-9 place-items-center rounded-lg bg-accent text-on-accent">
          <CalendarDays size={19} strokeWidth={2} aria-hidden="true" />
        </span>
        <Link href="/" className="text-lg font-semibold tracking-tight text-foreground">
          BookWise
        </Link>
      </header>
      <section className="landing-hero mx-auto max-w-3xl py-24 text-center sm:py-32">
        <p className="mb-5 text-sm font-medium text-accent">Appointment management, made simple</p>
        <h1 className="landing-hero-title text-4xl font-semibold leading-tight tracking-tight text-foreground sm:text-6xl">
          More time for the work you love.
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-base leading-7 text-muted sm:text-lg">
          Give customers an easy way to book, keep your team in sync, and see how your service
          business is growing.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Link href="/signup" className="bw-button bw-button-primary px-5 py-3">
            Sign up your business
          </Link>
          <Link href="/login" className="bw-button px-5 py-3">
            Log in
          </Link>
        </div>
        <p className="mt-5 text-sm text-muted">
          <Link
            href="/b/lotus-wellness"
            className="font-medium text-accent underline-offset-4 hover:underline"
          >
            Explore the demo booking page
          </Link>
        </p>
      </section>
      <section
        aria-label="Built for your business"
        className="grid gap-4 border-t border-border py-10 md:grid-cols-3 md:py-12"
      >
        {features.map(({ icon: Icon, title, description }) => (
          <article key={title} className="rounded-xl border border-border bg-surface p-6">
            <span className="mb-5 grid size-9 place-items-center rounded-lg bg-accent-soft text-accent">
              <Icon size={18} strokeWidth={2} aria-hidden="true" />
            </span>
            <h2 className="text-base font-semibold tracking-tight">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-muted">{description}</p>
          </article>
        ))}
      </section>
      <footer className="border-t border-border py-7 text-center text-xs leading-5 text-muted">
        BookWise is an open-source, self-contained local demo. Email goes to Mailpit. Subscription
        payments are simulated; no real charges or card details.
      </footer>
    </main>
  );
}
