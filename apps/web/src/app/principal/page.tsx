import { RoleWorkspacePlaceholder } from '../../components/role-workspace-placeholder';

export default function PrincipalHomePage() {
  return (
    <RoleWorkspacePlaceholder
      title="Principal Executive Portal"
      subtitle="Read-only institutional oversight."
      allowedRoles={['PRINCIPAL']}
      milestoneNote="M1 security, unified sign-in, and MFA verification are active. Institution-wide attendance dashboards, department comparisons, and reports arrive in Milestones M7–M8."
    />
  );
}
