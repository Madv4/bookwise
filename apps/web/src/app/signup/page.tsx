import { SignupForm } from '@/components/signup-form';
import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
export default function SignupPage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-32px)] max-w-lg flex-col justify-center px-6 py-12">
      <Link
        href="/"
        className="mb-8 inline-flex items-center gap-2 text-base font-semibold tracking-tight"
      >
        <span className="grid size-8 place-items-center rounded-lg bg-accent text-on-accent">
          <CalendarDays size={17} aria-hidden="true" />
        </span>
        BookWise
      </Link>
      <section className="bw-card p-7 sm:p-9">
        <h1 className="text-2xl font-semibold tracking-tight">Make room for better days.</h1>
        <p className="mb-7 mt-2 text-sm text-muted">
          Set up your business and share a booking page in minutes.
        </p>
        <SignupForm />
      </section>
    </main>
  );
}
