'use client';

import { AppShell } from '../../components/app-shell';
import { UserDirectoryPanel } from '../../components/user-directory-panel';

export default function HodHomePage() {
  return (
    <AppShell
      title="Head of Department Workspace"
      subtitle="Department-scoped identity, faculty/in-charge invitations, and departmental audit access."
      allowedRoles={['HOD']}
    >
      {(auth) => <UserDirectoryPanel auth={auth} />}
    </AppShell>
  );
}
