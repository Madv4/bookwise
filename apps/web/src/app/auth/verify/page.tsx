import { TokenForm } from '@/components/token-form';
import { z } from 'zod';
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const input = z
    .object({
      token: z.string().min(32).max(256),
      type: z.enum(['MAGIC_LINK', 'PASSWORD_RESET', 'EMAIL_VERIFY', 'STAFF_INVITE']),
    })
    .safeParse(await searchParams);
  return (
    <main className="mx-auto max-w-md px-6 py-20">
      <h1 className="mb-8 text-3xl font-bold">Verify your account</h1>
      {input.success ? <TokenForm {...input.data} /> : <p>This link is incomplete or invalid.</p>}
    </main>
  );
}
