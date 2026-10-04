'use client';
import { useHydrated } from '@/components/use-hydrated';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { signupSchema } from '@bookwise/shared';
import { z } from 'zod';
import { signIn } from 'next-auth/react';
import { apiCall } from '@/lib/api';
export function SignupForm() {
  const ready = useHydrated();
  const [error, setError] = useState('');
  const form = useForm<z.input<typeof signupSchema>, unknown, z.output<typeof signupSchema>>({
    resolver: zodResolver(signupSchema),
    defaultValues: { timezone: 'Asia/Kolkata', businessType: 'OTHER' },
  });
  async function submit(data: z.output<typeof signupSchema>) {
    try {
      const result = await apiCall('auth.signup', data, z.object({ token: z.string() }));
      const session = await signIn('credentials', { accessToken: result.token, redirect: false });
      if (session?.error) throw new Error('Account created. Please sign in.');
      window.location.assign('/app/onboarding');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create account');
    }
  }
  return (
    <form method="post" className="space-y-5" onSubmit={form.handleSubmit(submit)}>
      {(['name', 'email', 'password', 'businessName', 'slug', 'timezone'] as const).map((field) => (
        <label key={field} className="block">
          {
            {
              name: 'Your name',
              email: 'Email',
              password: 'Password (at least 10 characters)',
              businessName: 'Business name',
              slug: 'Booking address',
              timezone: 'Business timezone',
            }[field]
          }
          <input
            disabled={!ready}
            className="mt-2 w-full rounded border p-3"
            type={field === 'password' ? 'password' : field === 'email' ? 'email' : 'text'}
            autoComplete={field === 'password' ? 'new-password' : undefined}
            aria-invalid={!!form.formState.errors[field]}
            aria-describedby={field + '-error'}
            {...form.register(field)}
          />
          <span id={field + '-error'} role="alert" className="text-sm text-red-600">
            {form.formState.errors[field]?.message}
          </span>
        </label>
      ))}
      <p role="alert">{error}</p>
      <button
        className="w-full rounded bg-teal-700 p-3 font-semibold text-white"
        disabled={!ready || form.formState.isSubmitting}
      >
        {form.formState.isSubmitting ? 'Creating your business…' : 'Create free account'}
      </button>
    </form>
  );
}
