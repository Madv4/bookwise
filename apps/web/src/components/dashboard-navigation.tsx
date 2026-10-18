'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Bell,
  CalendarDays,
  FileText,
  KeyRound,
  Menu,
  X,
  CreditCard,
  Settings2,
} from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';
import { TenantSwitcher } from '@/components/tenant-switcher';
import { Notifications } from '@/components/notifications';

type Item = { href: string; label: string; icon: typeof CalendarDays };

export function DashboardNavigation({
  admin,
  token,
  tenantId,
}: {
  admin: boolean;
  token: string;
  tenantId: string;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const items: Item[] = [
    ...(admin ? [{ href: '/app/analytics', label: 'Analytics', icon: Activity }] : []),
    { href: '/app', label: 'Calendar', icon: CalendarDays },
    ...(admin ? [{ href: '/app/setup', label: 'Business setup', icon: Settings2 }] : []),
    { href: '/app/invoices', label: 'Invoices', icon: FileText },
    ...(admin ? [{ href: '/app/billing', label: 'Billing', icon: CreditCard }] : []),
    ...(admin ? [{ href: '/app/developers', label: 'Developers', icon: KeyRound }] : []),
    ...(admin ? [{ href: '/app/notifications', label: 'Delivery log', icon: Bell }] : []),
  ];
  return (
    <>
      <aside
        id="dashboard-navigation-menu"
        className="dashboard-sidebar"
        data-open={mobileOpen}
        aria-label="Workspace navigation"
      >
        <Link
          href="/app"
          className="flex items-center gap-2 px-3 text-lg font-semibold tracking-tight text-foreground"
        >
          <span className="grid size-8 place-items-center rounded-lg bg-accent text-on-accent">
            <CalendarDays size={17} strokeWidth={2} aria-hidden="true" />
          </span>
          BookWise
        </Link>
        <nav className="dashboard-nav" aria-label="Dashboard">
          {items.map(({ href, label, icon: Icon }) => {
            const current =
              href === '/app'
                ? pathname === '/app'
                : pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? 'page' : undefined}
                onClick={() => setMobileOpen(false)}
                className="dashboard-nav-link"
              >
                <Icon size={17} strokeWidth={2} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <header className="dashboard-topbar">
        <button
          type="button"
          className="bw-button dashboard-mobile-toggle"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          aria-controls="dashboard-navigation-menu"
          onClick={() => setMobileOpen((open) => !open)}
        >
          {mobileOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          <span className="sr-only">{mobileOpen ? 'Close navigation' : 'Open navigation'}</span>
        </button>
        <div className="dashboard-topbar-spacer" />
        <TenantSwitcher token={token} tenantId={tenantId} />
        <Notifications token={token} />
        <ThemeToggle inline />
      </header>
    </>
  );
}
