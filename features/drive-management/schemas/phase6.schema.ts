import { z } from 'zod';
import { permissionCapabilitiesSchema } from './phase3.schema';

export const submitAccessRequestSchema = z.object({
  clientId: z.string().min(1).max(128),
  folderId: z.string().min(1).max(128),
  capabilities: permissionCapabilitiesSchema.refine(
    (c) => c.canView || c.canUpload || c.canEdit || c.canDownload || c.canDelete || c.canShare,
    { message: 'Select at least one permission capability.' }
  ),
  requestedDurationDays: z
    .number()
    .int()
    .min(1)
    .max(365)
    .nullable()
    .optional()
    .default(30),
  reason: z
    .string()
    .trim()
    .min(10, 'Provide a clear business reason (at least 10 characters).')
    .max(1000),
});

export const cancelAccessRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
});

export const adminRequestsFilterSchema = z.object({
  workspaceId: z.string().trim().min(1).max(64).optional(),
  employeeId: z.string().trim().max(128).optional().default('ALL'),
  clientId: z.string().trim().max(128).optional().default('ALL'),
  folderId: z.string().trim().max(128).optional().default('ALL'),
  departmentId: z.string().trim().max(128).optional().default('ALL'),
  status: z
    .enum(['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'])
    .optional()
    .default('ALL'),
  dateFrom: z.string().trim().max(40).optional().default(''),
  dateTo: z.string().trim().max(40).optional().default(''),
});

export const approveAccessRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  approvedCapabilities: permissionCapabilitiesSchema,
  inheritChildren: z.boolean().optional().default(true),
  isOverride: z.boolean().optional().default(false),
  expiresAt: z.string().datetime().nullable().optional().default(null),
  internalNote: z.string().trim().max(1000).optional().default(''),
});

export const rejectAccessRequestSchema = z.object({
  requestId: z.string().min(1).max(128),
  internalNote: z
    .string()
    .trim()
    .min(3, 'Provide a brief reason or note when declining a request.')
    .max(1000),
});

export const activityLogsFilterSchema = z.object({
  workspaceId: z.string().trim().min(1).max(64).optional(),
  search: z.string().trim().max(160).optional().default(''),
  employeeId: z.string().trim().max(128).optional().default('ALL'),
  action: z.string().trim().max(80).optional().default('ALL'),
  category: z
    .enum([
      'ALL',
      'FILE_OPERATIONS',
      'PERMISSIONS',
      'ACCESS_REQUESTS',
      'GOOGLE_SYNC',
      'SECURITY',
    ])
    .optional()
    .default('ALL'),
  clientId: z.string().trim().max(128).optional().default('ALL'),
  folderId: z.string().trim().max(128).optional().default('ALL'),
  outcome: z.enum(['ALL', 'SUCCESS', 'FAILED']).optional().default('ALL'),
  dateFrom: z.string().trim().max(40).optional().default(''),
  dateTo: z.string().trim().max(40).optional().default(''),
  sortOrder: z.enum(['newest', 'oldest']).optional().default('newest'),
  page: z.number().int().min(1).max(500).optional().default(1),
  pageSize: z.number().int().min(5).max(200).optional().default(25),
});
