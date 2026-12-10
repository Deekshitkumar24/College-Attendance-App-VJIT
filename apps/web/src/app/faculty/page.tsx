import { RoleWorkspacePlaceholder } from '../../components/role-workspace-placeholder';

export default function FacultyHomePage() {
  return (
    <RoleWorkspacePlaceholder
      title="Subject Faculty Portal"
      subtitle="Session register and submission workspace."
      allowedRoles={['FACULTY']}
      milestoneNote="M1 identity, role switcher, and session security are active. Today's timetable sessions and rapid attendance register launch in Milestones M4–M5."
    />
  );
}
