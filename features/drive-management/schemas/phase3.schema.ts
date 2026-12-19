import { z } from 'zod';

export const permissionCapabilitiesSchema = z.object({
  canView: z.boolean(),
  canUpload: z.boolean(),
  canEdit: z.boolean(),
  canDownload: z.boolean(),
  canDelete: z.boolean(),
  canShare: z.boolean(),
});

export const listAccessAssignmentsSchema = z.object({
  workspaceId: z.string().trim().min(1).max(64).optional(),
  searchEmployee: z.string().trim().max(120).optional().default(''),
  searchClient: z.string().trim().max(120).optional().default(''),
  departmentId: z.string().trim().max(128).optional().default('ALL'),
  roleName: z.string().trim().max(64).optional().default('ALL'),
  status: z.enum(['ALL', 'ACTIVE', 'EXPIRED', 'REVOKED']).optional().default('ALL'),
  clientId: z.string().trim().max(128).optional().default('ALL'),
  folderId: z.string().trim().max(128).optional().default('ALL'),
  sortBy: z.enum(['recent', 'employeeName', 'expiresAt']).optional().default('recent'),
});

export const assignFolderPermissionSchema = z.object({
  userId: z.string().min(1).max(128),
  clientId: z.string().min(1).max(128),
  folderIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  capabilities: permissionCapabilitiesSchema,
  inheritChildren: z.boolean().default(true),
  isOverride: z.boolean().default(false),
  expiresAt: z.string().datetime().nullable().optional().default(null),
});

export const bulkAssignPermissionsSchema = z.object({
  userIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  folderIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  capabilities: permissionCapabilitiesSchema,
  inheritChildren: z.boolean().default(true),
  isOverride: z.boolean().default(false),
  expiresAt: z.string().datetime().nullable().optional().default(null),
});

export const revokeFolderPermissionSchema = z.object({
  permissionId: z.string().min(1).max(128),
});

export const myDriveQuerySchema = z.object({
  clientId: z.string().min(1).max(128).optional(),
  folderId: z.string().min(1).max(128).optional(),
  search: z.string().trim().max(120).optional().default(''),
});
