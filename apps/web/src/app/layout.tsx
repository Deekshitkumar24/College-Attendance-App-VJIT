import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { Metadata } from 'next';
import './globals.css';
import { DemoBanner } from '../components/demo-banner';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'AttendPro — Institutional Attendance Platform',
  description: 'Web-first institutional attendance platform (Milestone M0 Bootstrap).',
};

function readRuntimeAppEnv(): string {
  if (!process.env.APP_ENV) {
    const rootEnv = path.resolve(process.cwd(), '../../.env');
    if (fs.existsSync(rootEnv)) {
      dotenv.config({ path: rootEnv });
    }
  }
  return process.env.APP_ENV || process.env.NEXT_PUBLIC_APP_ENV || 'development';
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const appEnv = readRuntimeAppEnv();
  const demoSeedLoaded = appEnv.toLowerCase() !== 'production';

  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-sky-500 focus:px-4 focus:py-2 focus:text-slate-950 focus:font-semibold"
        >
          Skip to main content
        </a>
        <DemoBanner appEnv={appEnv} demoSeedLoaded={demoSeedLoaded} />
        {children}
      </body>
    </html>
  );
}
