import { CalendarDays } from 'lucide-react';
import { strings } from '@/lib/strings';
export default function Home() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <header className="flex items-center gap-3 text-xl font-bold">
        <CalendarDays className="text-teal-600" aria-hidden="true" />
        {strings.brand}
      </header>
      <section className="max-w-2xl py-24">
        <p className="mb-6 text-sm font-semibold uppercase tracking-widest text-teal-600">
          {strings.foundation}
        </p>
        <h1 className="text-5xl font-bold leading-tight">{strings.tagline}</h1>
        <p className="mt-6 text-xl opacity-75">{strings.description}</p>
        <p className="mt-12 rounded-xl border border-teal-600/25 p-6 text-sm leading-7">
          {strings.progress}
        </p>
      </section>
    </main>
  );
}
