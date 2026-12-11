'use client';

import { useState } from 'react';
import { AppShell } from '../../components/app-shell';
import { InstitutionStructurePanel } from '../../components/institution-structure-panel';
import { UserDirectoryPanel } from '../../components/user-directory-panel';

export default function AdminHomePage() {
  const [section, setSection] = useState<'accounts' | 'structure'>('accounts');

  return (
    <AppShell
      title="Main Administrator Portal"
      subtitle="Manage accounts, scoped role assignments, institution profile, departments, delegates, and student transfers."
      allowedRoles={['MAIN_ADMIN']}
    >
      {(auth) => (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2" role="navigation" aria-label="Administrator modules">
            <button
              type="button"
              onClick={() => setSection('accounts')}
              className={`min-h-[44px] rounded-md px-4 py-2 text-sm font-semibold ${
                section === 'accounts'
                  ? 'bg-sky-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              Accounts &amp; Roles
            </button>
            <button
              type="button"
              onClick={() => setSection('structure')}
              className={`min-h-[44px] rounded-md px-4 py-2 text-sm font-semibold ${
                section === 'structure'
                  ? 'bg-sky-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              Institution Structure &amp; Transfers
            </button>
          </div>
          {section === 'accounts' ? (
            <UserDirectoryPanel auth={auth} />
          ) : (
            <InstitutionStructurePanel auth={auth} />
          )}
        </div>
      )}
    </AppShell>
  );
}
