import { RoleWorkspacePlaceholder } from '../../components/role-workspace-placeholder';

export default function StudentHomePage() {
  return (
    <RoleWorkspacePlaceholder
      title="Student Attendance Portal"
      subtitle="Personal attendance breakdown, eligibility, and shortage calculator."
      allowedRoles={['STUDENT']}
      milestoneNote="M1 authentication (password and 6-digit email OTP in dev) is active. Subject attendance breakdowns, calendar, and shortage views launch in Milestones M6–M7."
    />
  );
}
