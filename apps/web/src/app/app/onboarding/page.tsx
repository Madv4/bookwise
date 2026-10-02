import Link from 'next/link';
export default function OnboardingPage() {
  return (
    <section>
      <h1 className="text-3xl font-bold">Welcome to BookWise</h1>
      <p className="mt-4">Your business account and weekday working hours are ready.</p>
      <ol className="mt-8 list-decimal space-y-4 pl-5">
        <li>Business details</li>
        <li>Add your services</li>
        <li>Invite your team</li>
        <li>Set working hours</li>
        <li>Share your booking link</li>
      </ol>
      <Link
        href="/app/setup"
        className="mt-8 inline-block rounded bg-teal-700 px-5 py-3 text-white"
      >
        Continue setup
      </Link>
    </section>
  );
}
