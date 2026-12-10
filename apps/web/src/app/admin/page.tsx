'use client';

import { AppShell } from '../../components/app-shell';
import { UserDirectoryPanel } from '../../components/user-directory-panel';

export default function AdminHomePage() {
  return (
    <AppShell
      title="Main Administrator Portal"
      subtitle="Manage accounts, scoped role assignments, activation invitations, and security lifecycle."
      allowedRoles={['MAIN_ADMIN']}
    >
      {(auth) => <UserDirectoryPanel auth={auth} />}
    </AppShell>
  );
}
