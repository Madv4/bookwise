import type { Metadata } from 'next';
import './globals.css';
import { ThemeToggle } from '@/components/theme-toggle';
export const metadata: Metadata = {
  title: 'BookWise — appointments, simply',
  description: 'Local appointment management for service businesses.',
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a href="#page-content" className="skip-link">
          Skip to content
        </a>
        <div id="page-content" tabIndex={-1}>
          {children}
        </div>
        <ThemeToggle />
      </body>
    </html>
  );
}
