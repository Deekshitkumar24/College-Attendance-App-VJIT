'use client';

import { useState } from 'react';
import { AppShell } from '../../components/app-shell';
import { ImportCentrePanel } from '../../components/import-centre-panel';
import { InstitutionStructurePanel } from '../../components/institution-structure-panel';
import { UserDirectoryPanel } from '../../components/user-directory-panel';

export default function HodHomePage() {
  const [section, setSection] = useState<'accounts' | 'structure' | 'imports'>('accounts');

  return (
    <AppShell
      title="Head of Department Workspace"
      subtitle="Department-scoped identity, overlay delegates, sections, faculty allocations, student transfers, and roster imports."
      allowedRoles={['HOD']}
    >
      {(auth) => (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2" role="navigation" aria-label="HOD workspace modules">
            <button
              type="button"
              onClick={() => setSection('accounts')}
              className={`min-h-[44px] rounded-md px-4 py-2 text-sm font-semibold ${
                section === 'accounts'
                  ? 'bg-sky-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              Department Staff &amp; Roles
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
              Department Structure &amp; Delegates
            </button>
            <button
              type="button"
              onClick={() => setSection('imports')}
              className={`min-h-[44px] rounded-md px-4 py-2 text-sm font-semibold ${
                section === 'imports'
                  ? 'bg-sky-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              Import Centre
            </button>
          </div>
          {section === 'accounts' ? (
            <UserDirectoryPanel auth={auth} />
          ) : section === 'structure' ? (
            <InstitutionStructurePanel auth={auth} />
          ) : (
            <ImportCentrePanel auth={auth} />
          )}
        </div>
      )}
    </AppShell>
  );
}
