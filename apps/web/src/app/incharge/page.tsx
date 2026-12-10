import { RoleWorkspacePlaceholder } from '../../components/role-workspace-placeholder';

export default function InchargeHomePage() {
  return (
    <RoleWorkspacePlaceholder
      title="Faculty In-Charge Workspace"
      subtitle="Section roster, subject allocations, and weekly timetable setup."
      allowedRoles={['INCHARGE']}
      milestoneNote="M1 authentication and role boundaries are active. Section rosters, Excel/CSV import (M3), and weekly timetable workflows (M4) follow in upcoming milestones."
    />
  );
}
