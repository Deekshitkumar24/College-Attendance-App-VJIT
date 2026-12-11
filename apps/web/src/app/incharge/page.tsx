'use client';

import { useState } from 'react';
import { AppShell } from '../../components/app-shell';
import { ImportCentrePanel } from '../../components/import-centre-panel';
import { InstitutionStructurePanel } from '../../components/institution-structure-panel';

export default function InchargeHomePage() {
  const [section, setSection] = useState<'structure' | 'imports'>('structure');

  return (
    <AppShell
      title="Faculty In-Charge Workspace"
      subtitle="Section subgroups, subject offerings, faculty allocations, assigned section student profiles, and section roster imports."
      allowedRoles={['INCHARGE']}
    >
      {(auth) => (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2" role="navigation" aria-label="In-charge workspace modules">
            <button
              type="button"
              onClick={() => setSection('structure')}
              className={`min-h-[44px] rounded-md px-4 py-2 text-sm font-semibold ${
                section === 'structure'
                  ? 'bg-sky-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              Sections &amp; Student Profiles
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
          {section === 'structure' ? (
            <InstitutionStructurePanel auth={auth} />
          ) : (
            <ImportCentrePanel auth={auth} />
          )}
        </div>
      )}
    </AppShell>
  );
}
