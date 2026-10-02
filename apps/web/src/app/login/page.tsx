import { AuthForm } from '@/components/auth-form';
export default function LoginPage() {
  return (
    <main className="mx-auto max-w-md px-6 py-20">
      <a href="/" className="font-bold text-teal-600">
        BookWise
      </a>
      <h1 className="mb-8 mt-12 text-3xl font-bold">Welcome back</h1>
      <AuthForm />
    </main>
  );
}
