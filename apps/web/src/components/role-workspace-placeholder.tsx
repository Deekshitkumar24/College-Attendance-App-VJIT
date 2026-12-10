'use client';

import type { Role } from '@attendpro/shared';
import { AppShell } from './app-shell';

interface RoleWorkspacePlaceholderProps {
  title: string;
  subtitle: string;
  allowedRoles: readonly Role[];
  milestoneNote: string;
}

export function RoleWorkspacePlaceholder({
  title,
  subtitle,
  allowedRoles,
  milestoneNote,
}: RoleWorkspacePlaceholderProps) {
  return (
    <AppShell title={title} subtitle={subtitle} allowedRoles={allowedRoles}>
      {(auth) => (
        <section
          aria-labelledby="workspace-scope-heading"
          className="rounded-xl border border-slate-800 bg-slate-900/90 p-6"
        >
          <h2 id="workspace-scope-heading" className="text-lg font-semibold text-white">
            Authenticated Workspace Boundary Verified
          </h2>
          <p className="mt-2 text-sm text-slate-300">
            Signed in as <span className="font-semibold text-white">{auth.user.fullName}</span> (
            <span className="font-mono text-sky-300">{auth.activeRole}</span>).
          </p>
          <p className="mt-3 text-sm text-slate-300">{milestoneNote}</p>
        </section>
      )}
    </AppShell>
  );
}
