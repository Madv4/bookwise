import Link from 'next/link';
export default function OnboardingPage() {
  return (
    <section className="mx-auto max-w-2xl">
      <div className="bw-card p-7 sm:p-9">
        <p className="mb-3 text-xs font-semibold text-accent">Getting started</p>
        <h1>Welcome to BookWise</h1>
        <p className="mt-3 text-sm text-muted">
          Your business account and weekday working hours are ready.
        </p>
        <ol className="mt-8 grid list-decimal gap-3 pl-5 sm:grid-cols-2">
          <li>Business details</li>
          <li>Add your services</li>
          <li>Invite your team</li>
          <li>Set working hours</li>
          <li>Share your booking link</li>
        </ol>
        <Link href="/app/setup" className="bw-button bw-button-primary mt-8">
          Continue setup
        </Link>
      </div>
    </section>
  );
}
