import { z } from 'zod';
import { permissionCapabilitiesSchema } from './phase3.schema';

export const matrixFilterSchema = z.object({
  workspaceId: z.string().trim().min(1).max(64).optional(),
  viewMode: z.enum(['employee', 'client', 'folder']).optional().default('employee'),
  searchEmployee: z.string().trim().max(120).optional().default(''),
  searchClient: z.string().trim().max(120).optional().default(''),
  departmentId: z.string().trim().max(128).optional().default('ALL'),
  roleName: z.string().trim().max(64).optional().default('ALL'),
  clientId: z.string().trim().max(128).optional().default('ALL'),
  folderId: z.string().trim().max(128).optional().default('ALL'),
  status: z.enum(['ALL', 'ACTIVE', 'EXPIRED', 'REVOKED', 'NONE']).optional().default('ALL'),
  permissionType: z
    .enum(['ALL', 'VIEW', 'UPLOAD', 'EDIT', 'DOWNLOAD', 'DELETE', 'SHARE'])
    .optional()
    .default('ALL'),
  sourceType: z
    .enum(['ALL', 'DIRECT', 'INHERITED', 'EXPLICIT_OVERRIDE'])
    .optional()
    .default('ALL'),
  page: z.number().int().min(1).max(500).optional().default(1),
  pageSize: z.number().int().min(5).max(200).optional().default(25),
});

export const matrixDetailQuerySchema = z.object({
  userId: z.string().min(1).max(128),
  folderId: z.string().min(1).max(128),
  capability: z.enum(['VIEW', 'UPLOAD', 'EDIT', 'DOWNLOAD', 'DELETE', 'SHARE']).nullable().optional(),
});

export const teamAccessFilterSchema = z.object({
  workspaceId: z.string().trim().min(1).max(64).optional(),
  search: z.string().trim().max(120).optional().default(''),
  departmentId: z.string().trim().max(128).optional().default('ALL'),
  roleName: z.string().trim().max(64).optional().default('ALL'),
  accessStatus: z
    .enum(['ALL', 'ACTIVE', 'EXPIRING_SOON', 'NO_ACCESS', 'REVOKED_ONLY'])
    .optional()
    .default('ALL'),
  clientId: z.string().trim().max(128).optional().default('ALL'),
  permissionType: z
    .enum(['ALL', 'VIEW', 'UPLOAD', 'EDIT', 'DOWNLOAD', 'DELETE', 'SHARE'])
    .optional()
    .default('ALL'),
});

export const employeeIdQuerySchema = z.object({
  userId: z.string().min(1).max(128),
});

export const bulkPermissionManageSchema = z.object({
  mode: z.enum(['SET', 'GRANT', 'REMOVE', 'SET_EXPIRY', 'REVOKE']),
  userIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  folderIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  capabilities: permissionCapabilitiesSchema.optional(),
  inheritChildren: z.boolean().optional().default(true),
  isOverride: z.boolean().optional().default(false),
  expiresAt: z.string().datetime().nullable().optional().default(null),
});

export const bulkRevokeSchema = z.object({
  userIds: z.array(z.string().min(1).max(128)).min(1).max(100),
  folderIds: z.array(z.string().min(1).max(128)).min(1).max(100),
});
