'use client';
import { useHydrated } from '@/components/use-hydrated';
import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { credentialsSchema } from '@bookwise/shared';
import { z } from 'zod';
import Link from 'next/link';
import { apiCall } from '@/lib/api';
export function AuthForm() {
  const ready = useHydrated();
  const [message, setMessage] = useState('');
  const form = useForm<z.infer<typeof credentialsSchema>>({
    resolver: zodResolver(credentialsSchema),
  });
  async function submit(data: z.infer<typeof credentialsSchema>) {
    setMessage('');
    try {
      const result = await signIn('credentials', { ...data, redirect: false });
      if (result?.error) setMessage('Email or password could not be verified.');
      else window.location.assign('/app');
    } catch {
      setMessage('Sign in is unavailable. Please try again.');
    }
  }
  async function magic(type: 'MAGIC_LINK' | 'PASSWORD_RESET') {
    const email = form.getValues('email');
    if (!z.string().email().safeParse(email).success) {
      form.setError('email', { message: 'Enter your email first.' });
      return;
    }
    try {
      await apiCall('auth.requestToken', { email, type }, z.object({ ok: z.literal(true) }));
      setMessage('If this email is registered, a link will arrive in your local inbox.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Request failed.');
    }
  }
  return (
    <form method="post" onSubmit={form.handleSubmit(submit)} className="space-y-5">
      <label className="block">
        Email
        <input
          disabled={!ready}
          type="email"
          autoComplete="email"
          className="mt-2 w-full rounded border p-3"
          aria-invalid={!!form.formState.errors.email}
          aria-describedby="auth-email-error"
          {...form.register('email')}
        />
        <span id="auth-email-error" role="alert" className="text-sm text-red-600">
          {form.formState.errors.email?.message}
        </span>
      </label>
      <label className="block">
        Password
        <input
          disabled={!ready}
          type="password"
          autoComplete="current-password"
          className="mt-2 w-full rounded border p-3"
          aria-invalid={!!form.formState.errors.password}
          aria-describedby="auth-password-error"
          {...form.register('password')}
        />
        <span id="auth-password-error" role="alert" className="text-sm text-red-600">
          {form.formState.errors.password?.message}
        </span>
      </label>
      <p role="status">{message}</p>
      <button
        disabled={!ready || form.formState.isSubmitting}
        className="w-full rounded bg-teal-700 p-3 font-semibold text-white"
      >
        {form.formState.isSubmitting ? 'Signing in…' : 'Sign in'}
      </button>
      <div className="flex flex-wrap justify-between gap-4 text-sm">
        <button type="button" onClick={() => void magic('MAGIC_LINK')} className="underline">
          Email me a sign-in link
        </button>
        <button type="button" onClick={() => void magic('PASSWORD_RESET')} className="underline">
          Reset password
        </button>
        <Link href="/signup" className="underline">
          Create a business
        </Link>
      </div>
    </form>
  );
}
