import { AuthForm } from '@/components/auth-form';
import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-32px)] max-w-md flex-col justify-center px-6 py-12">
      <Link
        href="/"
        className="mb-9 inline-flex items-center gap-2 text-base font-semibold tracking-tight"
      >
        <span className="grid size-8 place-items-center rounded-lg bg-accent text-on-accent">
          <CalendarDays size={17} aria-hidden="true" />
        </span>
        BookWise
      </Link>
      <section className="bw-card p-7 sm:p-9">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
        <p className="mt-2 mb-7 text-sm text-muted">Log in to manage your bookings and business.</p>
        <AuthForm />
      </section>
    </main>
  );
}
