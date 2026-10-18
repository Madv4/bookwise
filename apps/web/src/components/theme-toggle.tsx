'use client';
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
export function ThemeToggle({ inline = false }: { inline?: boolean }) {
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
      className={`bw-button ${inline ? 'theme-toggle-inline' : 'theme-toggle-floating'}`}
    >
      {dark ? (
        <Sun size={16} strokeWidth={2} aria-hidden="true" />
      ) : (
        <Moon size={16} strokeWidth={2} aria-hidden="true" />
      )}
      <span>{dark ? 'Light mode' : 'Dark mode'}</span>
    </button>
  );
}
