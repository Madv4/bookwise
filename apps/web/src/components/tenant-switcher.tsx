'use client';
import { useEffect, useState } from 'react';
import { signIn, signOut } from 'next-auth/react';
import { z } from 'zod';
import { apiCall } from '@/lib/api';
const output = z.object({
  items: z.array(z.object({ tenantId: z.string(), name: z.string(), role: z.string() })),
  nextCursor: z.string().nullable(),
});
export function TenantSwitcher({ token, tenantId }: { token: string; tenantId: string }) {
  const [items, setItems] = useState<z.infer<typeof output>['items']>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void apiCall('auth.memberships', { limit: 100 }, output, token, true)
      .then((data) => {
        if (active) setItems(data.items);
      })
      .catch(() => {
        if (active) setError('Could not load businesses');
      });
    return () => {
      active = false;
    };
  }, [token]);
  async function logout() {
    try {
      await signOut({ redirect: false });
      // Keep the browser's current origin, including local IP/hostname and port.
      window.location.assign('/login');
    } catch {
      setError('Could not sign out. Please try again.');
    }
  }
  async function change(id: string) {
    try {
      const result = await apiCall(
        'auth.switchTenant',
        { tenantId: id },
        z.object({ token: z.string() }),
        token,
      );
      const session = await signIn('credentials', { accessToken: result.token, redirect: false });
      if (session?.error) throw new Error();
      window.location.assign('/app');
    } catch {
      setError('Could not switch business');
    }
  }
  return (
    <div className="flex max-w-full flex-wrap items-center gap-4">
      <label className="sr-only" htmlFor="tenant-switch">
        Active business
      </label>
      <select
        id="tenant-switch"
        value={tenantId}
        onChange={(event) => void change(event.target.value)}
        className="rounded border p-2"
      >
        {!items.length && (
          <option value={tenantId}>
            {error ? 'Businesses unavailable' : 'Loading businesses…'}
          </option>
        )}
        {items.map((item) => (
          <option key={item.tenantId} value={item.tenantId}>
            {item.name} · {item.role}
          </option>
        ))}
      </select>
      <button onClick={() => void logout()} className="text-sm underline">
        Sign out
      </button>
      <span role="alert">{error}</span>
    </div>
  );
}
