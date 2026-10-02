import { strings } from '@/lib/strings';
export default function Loading() {
  return (
    <main role="status" className="animate-pulse p-12">
      {strings.loading}
    </main>
  );
}
