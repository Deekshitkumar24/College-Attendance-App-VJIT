import { z } from 'zod';

export const RoleSchema = z.enum([
  'MAIN_ADMIN',
  'PRINCIPAL',
  'HOD',
  'INCHARGE',
  'FACULTY',
  'STUDENT',
  'GUARDIAN',
  'AUDITOR',
  'EXAM_CELL',
]);
export type Role = z.infer<typeof RoleSchema>;

export const ScopeTypeSchema = z.enum([
  'INSTITUTION',
  'DEPARTMENT',
  'SECTION',
  'SUBJECT_OFFERING',
  'SELF',
]);
export type ScopeType = z.infer<typeof ScopeTypeSchema>;

export const UserStatusSchema = z.enum([
  'INVITED',
  'ACTIVE',
  'LOCKED',
  'SUSPENDED',
  'DEACTIVATED',
]);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const LoginRequestSchema = z.object({
  identifier: z.string().trim().min(2).max(160),
  password: z.string().min(1).max(200),
  rememberSharedDevice: z.boolean().optional(),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const MfaVerifyRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .min(6)
    .max(32)
    .transform((v) => v.replace(/\s+/g, '')),
});
export type MfaVerifyRequest = z.infer<typeof MfaVerifyRequestSchema>;

export const OtpRequestSchema = z.object({
  identifier: z.string().trim().min(2).max(160),
});
export type OtpRequest = z.infer<typeof OtpRequestSchema>;

export const OtpVerifyRequestSchema = z.object({
  identifier: z.string().trim().min(2).max(160),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
});
export type OtpVerifyRequest = z.infer<typeof OtpVerifyRequestSchema>;

export const ForgotPasswordRequestSchema = z.object({
  identifier: z.string().trim().min(2).max(160),
});
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequestSchema>;

export const ResetPasswordRequestSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: z.string().min(10).max(128),
});
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequestSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10).max(128),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const RoleAssignmentInputSchema = z.object({
  role: RoleSchema,
  scopeType: ScopeTypeSchema,
  scopeId: z.string().uuid().nullable().optional(),
  validTo: z.string().datetime().nullable().optional(),
  reason: z.string().trim().max(500).optional(),
});
export type RoleAssignmentInput = z.infer<typeof RoleAssignmentInputSchema>;

export const InviteUserRequestSchema = z.object({
  institutionalId: z.string().trim().min(2).max(64),
  fullName: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().max(24).optional(),
  assignments: z.array(RoleAssignmentInputSchema).min(1),
});
export type InviteUserRequest = z.infer<typeof InviteUserRequestSchema>;

export const ActivateInviteRequestSchema = z.object({
  password: z.string().min(10).max(128),
});
export type ActivateInviteRequest = z.infer<typeof ActivateInviteRequestSchema>;

export const RoleSwitchRequestSchema = z.object({
  role: RoleSchema,
});
export type RoleSwitchRequest = z.infer<typeof RoleSwitchRequestSchema>;

export const CreateRoleAssignmentRequestSchema = z.object({
  userId: z.string().uuid(),
  role: RoleSchema,
  scopeType: ScopeTypeSchema,
  scopeId: z.string().uuid().nullable().optional(),
  validTo: z.string().datetime().nullable().optional(),
  reason: z.string().trim().max(500).optional(),
});
export type CreateRoleAssignmentRequest = z.infer<typeof CreateRoleAssignmentRequestSchema>;

export const ReasonBodySchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type ReasonBody = z.infer<typeof ReasonBodySchema>;

export const AuditEventQuerySchema = z.object({
  departmentId: z.string().uuid().optional(),
  actorId: z.string().uuid().optional(),
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type AuditEventQuery = z.infer<typeof AuditEventQuerySchema>;
