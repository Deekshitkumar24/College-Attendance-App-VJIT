import { RoleWorkspacePlaceholder } from '../../components/role-workspace-placeholder';

export default function ExamCellHomePage() {
  return (
    <RoleWorkspacePlaceholder
      title="Exam Cell Portal"
      subtitle="Eligibility verification, condonation workflows, and approved exports."
      allowedRoles={['EXAM_CELL']}
      milestoneNote="M1 authentication and strict permission boundaries are active. Eligibility lists and condonation decisions arrive in Milestone M7."
    />
  );
}
