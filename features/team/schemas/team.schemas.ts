import { z } from 'zod';

export const teamUserIdSchema = z
  .string()
  .trim()
  .min(1, 'User ID is required.')
  .max(80);

export const createTeamMemberSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(120),
  email: z.string().trim().email('Valid email is required.').max(200),
  password: z.string().min(6).max(500).optional(),
  autoGeneratePassword: z.boolean().optional(),
  requirePasswordChange: z.boolean().optional(),
  roleTitle: z.string().trim().min(1, 'Role title is required.').max(120),
  systemRole: z.string().trim().max(80).optional(),
  roleId: z.string().trim().max(80).optional(),
  department: z.string().trim().min(1).max(80).optional(),
  departmentId: z.string().trim().max(80).optional(),
  loginRole: z
    .enum(['Admin', 'IT', 'Marketing', 'Operation', 'Backend', 'Finance', 'HR', 'Other'])
    .optional(),
  availability: z
    .enum(['Available', 'In Meeting', 'Focus Mode', 'On Leave'])
    .optional(),
  location: z.string().trim().max(120).optional(),
  bio: z.string().trim().max(500).optional(),
  teamId: z.string().trim().max(80).nullable().optional(),
  managerId: z.string().trim().max(80).nullable().optional(),
  teamLeadId: z.string().trim().max(80).nullable().optional(),
  employeeCode: z
    .string()
    .trim()
    .max(40)
    .regex(/^[A-Za-z0-9_-]*$/, 'Invalid employee code format.')
    .nullable()
    .optional(),
  employmentType: z
    .enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'])
    .optional(),
  phone: z.string().trim().max(32).optional(),
  onboardingStatus: z
    .enum(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD'])
    .optional(),
  onboardingTemplateId: z.string().trim().max(80).nullable().optional(),
  joiningDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Joining date must use YYYY-MM-DD format.')
    .optional(),
});

export const updateTeamMemberSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email('Valid email is required.').max(200).optional(),
  password: z
    .string()
    .max(500)
    .refine((v) => v.length === 0 || v.length >= 6, {
      message: 'Password must be at least 6 characters.',
    })
    .optional(),
  requirePasswordChange: z.boolean().optional(),
  roleTitle: z.string().trim().min(1).max(120).optional(),
  systemRole: z.string().trim().max(80).optional(),
  roleId: z.string().trim().max(80).optional(),
  department: z.string().trim().min(1).max(80).optional(),
  departmentId: z.string().trim().max(80).optional(),
  loginRole: z
    .enum(['Admin', 'IT', 'Marketing', 'Operation', 'Backend', 'Finance', 'HR', 'Other'])
    .optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  availability: z
    .enum(['Available', 'In Meeting', 'Focus Mode', 'On Leave'])
    .optional(),
  location: z.string().trim().max(120).optional(),
  bio: z.string().trim().max(500).optional(),
  initials: z.string().trim().max(8).optional(),
  teamId: z.string().trim().max(80).nullable().optional(),
  managerId: z.string().trim().max(80).nullable().optional(),
  teamLeadId: z.string().trim().max(80).nullable().optional(),
  employeeCode: z
    .string()
    .trim()
    .max(40)
    .regex(/^[A-Za-z0-9_-]*$/, 'Invalid employee code format.')
    .nullable()
    .optional(),
  employmentType: z
    .enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'])
    .optional(),
  phone: z.string().trim().max(32).optional(),
  onboardingStatus: z
    .enum(['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD'])
    .optional(),
  onboardingTemplateId: z.string().trim().max(80).nullable().optional(),
  joiningDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Joining date must use YYYY-MM-DD format.')
    .optional(),
});

export const resetEmployeePasswordSchema = z
  .object({
    password: z.string().max(500).optional(),
    autoGenerate: z.boolean().optional(),
    requirePasswordChange: z.boolean().optional(),
  })
  .refine(
    (v) =>
      Boolean(v.autoGenerate) || Boolean(v.password && v.password.length >= 6),
    {
      message: 'Password must be at least 6 characters unless auto-generated.',
    }
  );

export const deleteTeamMemberOptionsSchema = z
  .object({
    reassignToUserId: z.string().trim().max(80).nullable().optional(),
    acknowledgeOutstanding: z.boolean().optional(),
  })
  .optional();

export const usersDirectoryQuerySchema = z
  .object({
    search: z.string().trim().max(120).optional(),
    departmentId: z.string().trim().max(80).optional(),
    teamId: z.string().trim().max(80).optional(),
    roleId: z.string().trim().max(80).optional(),
    status: z.enum(['ALL', 'ACTIVE', 'INACTIVE', 'DELETED']).optional(),
    employmentType: z
      .enum(['ALL', 'FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'])
      .optional(),
    page: z.number().int().min(1).max(1000).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
  })
  .optional();
