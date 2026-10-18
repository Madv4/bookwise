'use client';
import { strings } from '@/lib/strings';
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main role="alert" className="p-12">
      <h1>{strings.error}</h1>
      <button onClick={reset} className="mt-4 rounded bg-accent px-4 py-2 text-on-accent">
        {strings.retry}
      </button>
    </main>
  );
}
