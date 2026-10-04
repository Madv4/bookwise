'use client';
import { useEffect, useState } from 'react';
export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem('bookwise-theme');
    const value = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    setDark(value);
    document.documentElement.dataset.theme = value ? 'dark' : 'light';
  }, []);
  return (
    <button
      type="button"
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={() => {
        const value = !dark;
        setDark(value);
        document.documentElement.dataset.theme = value ? 'dark' : 'light';
        localStorage.setItem('bookwise-theme', value ? 'dark' : 'light');
      }}
      className="fixed bottom-4 right-4 z-50 rounded-full border bg-[var(--background)] px-4 py-3 text-sm shadow-lg"
    >
      {dark ? 'Light mode' : 'Dark mode'}
    </button>
  );
}
