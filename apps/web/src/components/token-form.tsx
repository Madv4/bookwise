'use client';
import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { z } from 'zod';
import { apiCall } from '@/lib/api';
export function TokenForm({ token, type }: { token: string; type: string }) {
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setMessage('');
    try {
      const reset = type === 'PASSWORD_RESET' || type === 'STAFF_INVITE';
      if (reset) z.string().min(10).max(128).parse(password);
      const result = await apiCall(
        type === 'STAFF_INVITE' ? 'auth.acceptInvite' : 'auth.consumeToken',
        type === 'STAFF_INVITE'
          ? { token, password }
          : { token, type, ...(reset ? { password } : {}) },
        z.object({ token: z.string() }),
      );
      const session = await signIn('credentials', { accessToken: result.token, redirect: false });
      if (session?.error) throw new Error('Please sign in to continue.');
      window.location.assign('/app');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Link could not be verified');
    } finally {
      setPending(false);
    }
  }
  return (
    <form method="post" onSubmit={submit} className="space-y-6">
      {(type === 'PASSWORD_RESET' || type === 'STAFF_INVITE') && (
        <label className="block">
          {type === 'STAFF_INVITE'
            ? 'Choose a password, or enter your existing account password'
            : 'New password'}
          <input
            type="password"
            minLength={10}
            maxLength={128}
            required
            autoComplete="new-password"
            className="mt-2 w-full rounded border p-3"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
      )}
      <p role="alert">{message}</p>
      <button disabled={pending} className="rounded bg-teal-700 px-6 py-3 text-white">
        {pending ? 'Verifying…' : 'Continue securely'}
      </button>
    </form>
  );
}
