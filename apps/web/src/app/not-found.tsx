import Link from 'next/link';
import { strings } from '@/lib/strings';
export default function NotFound() {
  return (
    <main className="p-12">
      <h1>{strings.notFound}</h1>
      <Link href="/" className="mt-4 inline-block underline">
        {strings.home}
      </Link>
    </main>
  );
}
