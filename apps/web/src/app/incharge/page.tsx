'use client';

import { AppShell } from '../../components/app-shell';
import { InstitutionStructurePanel } from '../../components/institution-structure-panel';

export default function InchargeHomePage() {
  return (
    <AppShell
      title="Faculty In-Charge Workspace"
      subtitle="Section subgroups, subject offerings, faculty allocations, and assigned section student profiles."
      allowedRoles={['INCHARGE']}
    >
      {(auth) => <InstitutionStructurePanel auth={auth} />}
    </AppShell>
  );
}
