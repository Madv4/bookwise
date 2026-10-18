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
    <main className="mx-auto flex min-h-[calc(100vh-32px)] max-w-md flex-col justify-center px-6 py-12">
      <section className="bw-card p-7 sm:p-9">
        <h1 className="text-2xl font-semibold tracking-tight">Verify your account</h1>
        <p className="mb-7 mt-2 text-sm text-muted">
          Continue securely to finish signing in or setting up your account.
        </p>
        {input.success ? (
          <TokenForm {...input.data} />
        ) : (
          <p role="alert" className="bw-error">
            This link is incomplete or invalid.
          </p>
        )}
      </section>
    </main>
  );
}
