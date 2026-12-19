import { z } from 'zod';

const safeNameRegex = /^[^/\\<>:"|?*\x00-\x1F]+$/;

export const folderSegmentSchema = z
  .string()
  .trim()
  .min(1, 'Name is required.')
  .max(80, 'Name must be 80 characters or fewer.')
  .refine((val) => val !== '.' && val !== '..', 'Invalid relative path segment.')
  .refine((val) => safeNameRegex.test(val), 'Name contains invalid path characters.');

export const listClientsSchema = z.object({
  workspaceId: z.string().trim().min(1).max(64).optional(),
  search: z.string().trim().max(120).optional().default(''),
  status: z.enum(['ALL', 'ACTIVE', 'ARCHIVED']).optional().default('ALL'),
  assignedEmployeeId: z.string().trim().max(128).optional().default('ALL'),
  sortBy: z.enum(['name', 'code', 'updatedAt', 'createdAt']).optional().default('updatedAt'),
  sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
  page: z.number().int().min(1).max(500).optional().default(1),
  pageSize: z.number().int().min(5).max(100).optional().default(12),
});

export const createClientSchema = z.object({
  workspaceId: z.string().trim().min(1).max(64).optional(),
  name: folderSegmentSchema,
  code: z
    .string()
    .trim()
    .min(2, 'Client code must be at least 2 characters.')
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/, 'Code can only use letters, numbers, hyphens, or underscores.')
    .transform((v) => v.toUpperCase()),
  contactPerson: z.string().trim().max(120).optional().default(''),
  contactEmail: z
    .string()
    .trim()
    .max(160)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Invalid email address.')
    .optional()
    .default(''),
  phone: z.string().trim().max(40).optional().default(''),
  businessType: z.string().trim().max(80).optional().default(''),
  assignedEmployeeId: z.string().trim().max(128).nullable().optional().default(null),
  notes: z.string().trim().max(2000).optional().default(''),
  templateMode: z.enum(['STANDARD_SERVICES', 'CUSTOM_FOLDERS', 'BLANK']).default('STANDARD_SERVICES'),
  services: z.array(folderSegmentSchema).max(20).optional().default([]),
  documentSubfolders: z.array(folderSegmentSchema).max(30).optional().default([]),
  customPaths: z.array(z.string().trim().min(1).max(240)).max(50).optional().default([]),
});

export const updateClientSchema = z.object({
  clientId: z.string().min(1).max(128),
  name: folderSegmentSchema,
  contactPerson: z.string().trim().max(120).optional().default(''),
  contactEmail: z
    .string()
    .trim()
    .max(160)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Invalid email address.')
    .optional()
    .default(''),
  phone: z.string().trim().max(40).optional().default(''),
  businessType: z.string().trim().max(80).optional().default(''),
  assignedEmployeeId: z.string().trim().max(128).nullable().optional().default(null),
  notes: z.string().trim().max(2000).optional().default(''),
});

export const archiveClientSchema = z.object({
  clientId: z.string().min(1).max(128),
  archived: z.boolean(),
});

export const listClientFoldersSchema = z.object({
  clientId: z.string().min(1).max(128),
  includeArchived: z.boolean().optional().default(false),
});

export const createFolderSchema = z.object({
  clientId: z.string().min(1).max(128),
  parentId: z.string().min(1).max(128).nullable().optional().default(null),
  name: folderSegmentSchema,
  serviceName: z.string().trim().max(80).optional().default(''),
  isSensitive: z.boolean().optional().default(false),
});

export const renameFolderSchema = z.object({
  folderId: z.string().min(1).max(128),
  name: folderSegmentSchema,
});

export const archiveFolderSchema = z.object({
  folderId: z.string().min(1).max(128),
  archived: z.boolean(),
});

export const moveFolderSchema = z.object({
  folderId: z.string().min(1).max(128),
  targetParentId: z.string().min(1).max(128),
});

export const deleteFolderSchema = z.object({
  folderId: z.string().min(1).max(128),
});

export const listFolderDocumentsSchema = z.object({
  clientId: z.string().min(1).max(128),
  folderId: z.string().min(1).max(128).optional(),
  search: z.string().trim().max(120).optional().default(''),
  fileType: z.enum(['all', 'pdf', 'word', 'excel', 'image']).optional().default('all'),
  dateRange: z.enum(['all', '7d', '30d', '90d']).optional().default('all'),
  includeArchived: z.boolean().optional().default(false),
});

export const renameDocumentSchema = z.object({
  documentId: z.string().min(1).max(128),
  name: folderSegmentSchema,
});

export const moveDocumentSchema = z.object({
  documentId: z.string().min(1).max(128),
  targetFolderId: z.string().min(1).max(128),
});

export const archiveDocumentSchema = z.object({
  documentId: z.string().min(1).max(128),
  archived: z.boolean(),
});

export const deleteDocumentSchema = z.object({
  documentId: z.string().min(1).max(128),
});
