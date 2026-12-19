import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  encodeNotificationCursor,
  summarizeCategoryUnreadRows,
} from '../utils';
import { findUserPreferencesForUsers } from './notification-preference.repository';
import type {
  NotificationCategory,
  NotificationDbClient,
  NotificationDeduplicationMode,
  NotificationDeltaSyncResult,
  NotificationFeedPageResult,
  NotificationFeedStatusFilter,
  NotificationRecordDTO,
  NotificationSeverity,
  NotificationSortOrder,
  NotificationStateDelta,
  OwnedNotificationMutationOperation,
  RecipientContactInfo,
  UnreadCountSummary,
  UserNotificationPreferenceDTO,
  WorkspaceNotificationPolicyFlags,
} from '../types';

export interface NotificationCreateRowInput {
  workspaceId: string;
  userId: string;
  actorId: string | null;
  category: NotificationCategory;
  eventType: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  link: string;
  targetId: string | null;
  targetType: string | null;
  metadataJson: string;
}

export async function findActiveWorkspaceUserIds(
  db: NotificationDbClient,
  workspaceId: string,
  userIds: string[]
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await db.user.findMany({
    where: {
      id: { in: userIds },
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function findActiveWorkspaceRecipientContacts(
  db: NotificationDbClient,
  workspaceId: string,
  userIds: string[]
): Promise<RecipientContactInfo[]> {
  if (userIds.length === 0) return [];
  const rows = await db.user.findMany({
    where: {
      id: { in: userIds },
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
    },
  });
  return rows;
}

export async function findActiveWorkspaceAdminIds(
  workspaceId: string
): Promise<string[]> {
  const rows = await prisma.user.findMany({
    where: {
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
      role: { isAdmin: true },
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function findActiveFinanceApproverIds(
  workspaceId: string
): Promise<string[]> {
  const [financeAdmins, oversightAdmins] = await Promise.all([
    prisma.financeModuleAccess.findMany({
      where: {
        workspaceId,
        isActive: true,
        financeRole: 'FINANCE_ADMIN',
        user: {
          workspaceId,
          status: 'ACTIVE',
          deletedAt: null,
        },
      },
      select: { userId: true },
    }),
    findActiveWorkspaceAdminIds(workspaceId),
  ]);

  return Array.from(
    new Set([
      ...financeAdmins.map((row) => row.userId),
      ...oversightAdmins,
    ])
  );
}

export async function findActiveHrReviewerIds(
  workspaceId: string
): Promise<string[]> {
  const rows = await prisma.user.findMany({
    where: {
      workspaceId,
      status: 'ACTIVE',
      deletedAt: null,
      OR: [
        { role: { isAdmin: true } },
        {
          role: {
            rolePermissions: {
              some: {
                permission: {
                  key: { in: ['hr.documents.verify', 'hr.documents.manage'] },
                },
              },
            },
          },
        },
      ],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function findExistingIdempotentNotifications(
  db: NotificationDbClient,
  params: {
    workspaceId: string;
    userIds: string[];
    idempotencyKeys: string[];
  }
): Promise<Array<{ userId: string; idempotencyKey: string }>> {
  if (params.userIds.length === 0 || params.idempotencyKeys.length === 0) {
    return [];
  }

  const rows = await db.notification.findMany({
    where: {
      workspaceId: params.workspaceId,
      userId: { in: params.userIds },
      OR: params.idempotencyKeys.map((key) => ({
        metadataJson: {
          contains: `"idempotencyKey":${JSON.stringify(key)}`,
        },
      })),
    },
    select: {
      userId: true,
      metadataJson: true,
    },
  });

  const keySet = new Set(params.idempotencyKeys);
  const matches: Array<{ userId: string; idempotencyKey: string }> = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.metadataJson) as Record<string, unknown>;
      if (
        typeof parsed.idempotencyKey === 'string' &&
        keySet.has(parsed.idempotencyKey)
      ) {
        matches.push({
          userId: row.userId,
          idempotencyKey: parsed.idempotencyKey,
        });
      }
    } catch {
      // ignore malformed historical metadata
    }
  }
  return matches;
}

export async function findWorkspaceNotificationPolicyFlags(
  db: NotificationDbClient,
  workspaceId: string
): Promise<WorkspaceNotificationPolicyFlags> {
  const row = await db.workspaceSettings.findUnique({
    where: { id: workspaceId },
    select: {
      emailNotifications: true,
      deadlineReminders: true,
      commentMentions: true,
    },
  });
  return {
    emailNotifications: row?.emailNotifications ?? true,
    deadlineReminders: row?.deadlineReminders ?? true,
    commentMentions: row?.commentMentions ?? true,
  };
}

export interface DispatcherPreflightBundle {
  contacts: RecipientContactInfo[];
  workspacePolicy: WorkspaceNotificationPolicyFlags;
  userPreferences: UserNotificationPreferenceDTO[];
}

interface RawDispatcherPreflightRow {
  contacts: RecipientContactInfo[] | string | null;
  workspacePolicy: WorkspaceNotificationPolicyFlags | string | null;
  userPreferences: UserNotificationPreferenceDTO[] | string | null;
}

function parseJsonValue<T>(value: T | string | null | undefined, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value;
}

/**
 * Fetches active recipient contacts (optional), workspace notification policy,
 * and recipient notification preferences in a single PostgreSQL round-trip.
 */
export async function fetchDispatcherPreflightBundle(
  db: NotificationDbClient,
  params: {
    workspaceId: string;
    userIds: string[];
    skipUserLookup?: boolean;
  }
): Promise<DispatcherPreflightBundle> {
  if (params.userIds.length === 0) {
    return {
      contacts: [],
      workspacePolicy: {
        emailNotifications: true,
        deadlineReminders: true,
        commentMentions: true,
      },
      userPreferences: [],
    };
  }

  const queryRawFn = (
    db as {
      $queryRaw?: <T = unknown>(
        query: TemplateStringsArray | Prisma.Sql,
        ...values: unknown[]
      ) => Promise<T>;
    }
  ).$queryRaw;

  if (typeof queryRawFn !== 'function') {
    const [contacts, workspacePolicy, userPreferences] = await Promise.all([
      params.skipUserLookup
        ? Promise.resolve(
            params.userIds.map((id) => ({
              id,
              name: 'Team Member',
              email: '',
              phone: '',
            }))
          )
        : findActiveWorkspaceRecipientContacts(
            db,
            params.workspaceId,
            params.userIds
          ),
      findWorkspaceNotificationPolicyFlags(db, params.workspaceId),
      findUserPreferencesForUsers(db, params.workspaceId, params.userIds),
    ]);

    return {
      contacts,
      workspacePolicy,
      userPreferences,
    };
  }

  const rows = await (
    db as typeof prisma
  ).$queryRaw<RawDispatcherPreflightRow[]>`
    SELECT
      CASE
        WHEN ${Boolean(params.skipUserLookup)} THEN '[]'::json
        ELSE COALESCE(
          (
            SELECT json_agg(json_build_object(
              'id', u."id",
              'name', u."name",
              'email', u."email",
              'phone', u."phone"
            ))
            FROM "User" u
            WHERE u."workspaceId" = ${params.workspaceId}
              AND u."status" = 'ACTIVE'
              AND u."deletedAt" IS NULL
              AND u."id" = ANY(${params.userIds}::text[])
          ),
          '[]'::json
        )
      END AS "contacts",
      (
        SELECT json_build_object(
          'emailNotifications', ws."emailNotifications",
          'deadlineReminders', ws."deadlineReminders",
          'commentMentions', ws."commentMentions"
        )
        FROM "WorkspaceSettings" ws
        WHERE ws."id" = ${params.workspaceId}
        LIMIT 1
      ) AS "workspacePolicy",
      COALESCE(
        (
          SELECT json_agg(json_build_object(
            'id', p."id",
            'workspaceId', p."workspaceId",
            'userId', p."userId",
            'preferenceScope', p."preferenceScope"::text,
            'category', p."category"::text,
            'eventType', p."eventType",
            'enabled', p."enabled",
            'inAppEnabled', p."inAppEnabled",
            'emailEnabled', p."emailEnabled",
            'whatsAppEnabled', p."whatsAppEnabled",
            'createdAt', to_char(p."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updatedAt', to_char(p."updatedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          ))
          FROM "UserNotificationPreference" p
          WHERE p."workspaceId" = ${params.workspaceId}
            AND p."userId" = ANY(${params.userIds}::text[])
        ),
        '[]'::json
      ) AS "userPreferences"
  `;

  const row = rows[0];
  const contacts = params.skipUserLookup
    ? params.userIds.map((id) => ({
        id,
        name: 'Team Member',
        email: '',
        phone: '',
      }))
    : parseJsonValue<RecipientContactInfo[]>(row?.contacts, []);
  const policyRaw = parseJsonValue<Partial<WorkspaceNotificationPolicyFlags> | null>(
    row?.workspacePolicy,
    null
  );
  const userPreferences = parseJsonValue<UserNotificationPreferenceDTO[]>(
    row?.userPreferences,
    []
  );

  return {
    contacts,
    workspacePolicy: {
      emailNotifications: policyRaw?.emailNotifications ?? true,
      deadlineReminders: policyRaw?.deadlineReminders ?? true,
      commentMentions: policyRaw?.commentMentions ?? true,
    },
    userPreferences,
  };
}

export async function findExistingNotificationsForDedup(
  db: NotificationDbClient,
  params: {
    workspaceId: string;
    userIds: string[];
    targetIds: string[];
    mode: Exclude<NotificationDeduplicationMode, 'NONE'>;
  }
) {
  if (params.userIds.length === 0) return [];

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const where: Prisma.NotificationWhereInput = {
    workspaceId: params.workspaceId,
    userId: { in: params.userIds },
    archivedAt: null,
    ...(params.targetIds.length > 0 && {
      targetId: { in: params.targetIds },
    }),
    ...(params.mode === 'UNREAD_OR_SAME_DAY'
      ? { OR: [{ read: false }, { createdAt: { gte: startOfDay } }] }
      : { read: false }),
  };

  return db.notification.findMany({
    where,
    select: {
      userId: true,
      targetId: true,
      targetType: true,
      title: true,
    },
  });
}

export async function createNotificationsBatchRecords(
  db: NotificationDbClient,
  rows: NotificationCreateRowInput[]
): Promise<number> {
  if (rows.length === 0) return 0;
  const result = await db.notification.createMany({
    data: rows,
  });
  return result.count;
}

export function mapNotificationRowToDTO(row: {
  id: string;
  workspaceId: string;
  userId: string;
  actorId: string | null;
  category: NotificationCategory;
  eventType: string;
  severity: NotificationSeverity;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  readAt: Date | null;
  archivedAt: Date | null;
  link: string;
  targetId: string | null;
  targetType: string | null;
  metadataJson: string;
  createdAt: Date;
}): NotificationRecordDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    actorId: row.actorId,
    category: row.category,
    eventType: row.eventType,
    severity: row.severity,
    title: row.title,
    message: row.message,
    timestamp: row.timestamp,
    read: row.read,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    link: row.link,
    targetId: row.targetId,
    targetType: row.targetType,
    metadataJson: row.metadataJson,
    createdAt: row.createdAt.toISOString(),
  };
}

export function buildNotificationFeedWhere(params: {
  workspaceId: string;
  userId: string;
  status: NotificationFeedStatusFilter;
  category?: NotificationCategory;
  severity?: NotificationSeverity;
  search?: string;
}): Prisma.NotificationWhereInput {
  const searchTerm = params.search?.trim();
  const statusCondition: Prisma.NotificationWhereInput =
    params.status === 'UNREAD'
      ? { archivedAt: null, read: false }
      : params.status === 'READ'
        ? { archivedAt: null, read: true }
        : params.status === 'ARCHIVED'
          ? { archivedAt: { not: null } }
          : { archivedAt: null };

  return {
    workspaceId: params.workspaceId,
    userId: params.userId,
    ...statusCondition,
    ...(params.category && { category: params.category }),
    ...(params.severity && { severity: params.severity }),
    ...(searchTerm && {
      OR: [
        { title: { contains: searchTerm, mode: 'insensitive' } },
        { message: { contains: searchTerm, mode: 'insensitive' } },
      ],
    }),
  };
}

export function buildSeekCursorCondition(
  cursor: { createdAt: Date; id: string },
  sort: NotificationSortOrder
): Prisma.NotificationWhereInput {
  if (sort === 'oldest') {
    return {
      OR: [
        { createdAt: { gt: cursor.createdAt } },
        {
          AND: [
            { createdAt: cursor.createdAt },
            { id: { gt: cursor.id } },
          ],
        },
      ],
    };
  }
  return {
    OR: [
      { createdAt: { lt: cursor.createdAt } },
      {
        AND: [
          { createdAt: cursor.createdAt },
          { id: { lt: cursor.id } },
        ],
      },
    ],
  };
}

export async function aggregateUserUnreadCountsByCategory(
  db: NotificationDbClient,
  workspaceId: string,
  userId: string
): Promise<UnreadCountSummary> {
  const grouped = await db.notification.groupBy({
    by: ['category'],
    where: {
      workspaceId,
      userId,
      read: false,
      archivedAt: null,
    },
    _count: { _all: true },
  });

  return summarizeCategoryUnreadRows(
    grouped.map((g) => ({
      category: g.category,
      count: g._count._all,
    }))
  );
}

export async function fetchNotificationFeedPageRecords(params: {
  workspaceId: string;
  userId: string;
  cursor?: { createdAt: Date; id: string };
  limit: number;
  status: NotificationFeedStatusFilter;
  category?: NotificationCategory;
  severity?: NotificationSeverity;
  search?: string;
  sort: NotificationSortOrder;
}): Promise<NotificationFeedPageResult> {
  const baseWhere = buildNotificationFeedWhere({
    workspaceId: params.workspaceId,
    userId: params.userId,
    status: params.status,
    category: params.category,
    severity: params.severity,
    search: params.search,
  });

  const pagedWhere: Prisma.NotificationWhereInput = params.cursor
    ? {
        AND: [baseWhere, buildSeekCursorCondition(params.cursor, params.sort)],
      }
    : baseWhere;

  const sortDir: Prisma.SortOrder = params.sort === 'oldest' ? 'asc' : 'desc';

  const [rows, totalCount, unreadSummary] = await Promise.all([
    prisma.notification.findMany({
      where: pagedWhere,
      orderBy: [{ createdAt: sortDir }, { id: sortDir }],
      take: params.limit + 1,
    }),
    prisma.notification.count({ where: baseWhere }),
    aggregateUserUnreadCountsByCategory(prisma, params.workspaceId, params.userId),
  ]);

  const hasMore = rows.length > params.limit;
  const sliced = hasMore ? rows.slice(0, params.limit) : rows;
  const lastRow = sliced[sliced.length - 1];
  const nextCursor =
    hasMore && lastRow
      ? encodeNotificationCursor({
          createdAt: lastRow.createdAt.toISOString(),
          id: lastRow.id,
        })
      : null;

  return {
    items: sliced.map(mapNotificationRowToDTO),
    nextCursor,
    hasMore,
    totalCount,
    unreadCount: unreadSummary.unreadCount,
    byCategory: unreadSummary.byCategory,
  };
}

export async function listUserNotificationRecords(params: {
  workspaceId: string;
  userId: string;
  page: number;
  pageSize: number;
  unreadOnly?: boolean;
  category?: NotificationCategory;
  search?: string;
  includeArchived?: boolean;
}) {
  const searchTerm = params.search?.trim();
  const baseWhere: Prisma.NotificationWhereInput = {
    workspaceId: params.workspaceId,
    userId: params.userId,
    ...(!params.includeArchived && { archivedAt: null }),
    ...(params.unreadOnly && { read: false }),
    ...(params.category && { category: params.category }),
    ...(searchTerm && {
      OR: [
        { title: { contains: searchTerm, mode: 'insensitive' } },
        { message: { contains: searchTerm, mode: 'insensitive' } },
      ],
    }),
  };

  const [rows, total, unreadSummary] = await Promise.all([
    prisma.notification.findMany({
      where: baseWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
    prisma.notification.count({ where: baseWhere }),
    aggregateUserUnreadCountsByCategory(prisma, params.workspaceId, params.userId),
  ]);

  return {
    items: rows.map(mapNotificationRowToDTO),
    total,
    unreadCount: unreadSummary.unreadCount,
  };
}

export async function countUserUnreadNotificationRecords(
  workspaceId: string,
  userId: string
): Promise<number> {
  return prisma.notification.count({
    where: {
      workspaceId,
      userId,
      read: false,
      archivedAt: null,
    },
  });
}

export async function executeOwnedNotificationMutation(params: {
  workspaceId: string;
  userId: string;
  notificationId: string;
  operation: OwnedNotificationMutationOperation;
}): Promise<
  | { found: false }
  | { found: true; updated: boolean; summary: UnreadCountSummary }
> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.notification.findFirst({
      where: {
        id: params.notificationId,
        userId: params.userId,
        workspaceId: params.workspaceId,
      },
      select: { id: true, read: true, archivedAt: true },
    });
    if (!existing) {
      return { found: false };
    }

    const now = new Date();
    let updatedCount = 0;

    if (params.operation === 'MARK_READ' && !existing.read) {
      const res = await tx.notification.updateMany({
        where: {
          id: existing.id,
          userId: params.userId,
          workspaceId: params.workspaceId,
          read: false,
        },
        data: { read: true, readAt: now },
      });
      updatedCount = res.count;
    } else if (params.operation === 'MARK_UNREAD' && existing.read) {
      const res = await tx.notification.updateMany({
        where: {
          id: existing.id,
          userId: params.userId,
          workspaceId: params.workspaceId,
          read: true,
        },
        data: { read: false, readAt: null },
      });
      updatedCount = res.count;
    } else if (params.operation === 'ARCHIVE' && existing.archivedAt === null) {
      const res = await tx.notification.updateMany({
        where: {
          id: existing.id,
          userId: params.userId,
          workspaceId: params.workspaceId,
          archivedAt: null,
        },
        data: { archivedAt: now },
      });
      updatedCount = res.count;
    } else if (params.operation === 'RESTORE' && existing.archivedAt !== null) {
      const res = await tx.notification.updateMany({
        where: {
          id: existing.id,
          userId: params.userId,
          workspaceId: params.workspaceId,
          archivedAt: { not: null },
        },
        data: { archivedAt: null },
      });
      updatedCount = res.count;
    } else if (params.operation === 'DELETE') {
      const res = await tx.notification.deleteMany({
        where: {
          id: existing.id,
          userId: params.userId,
          workspaceId: params.workspaceId,
        },
      });
      updatedCount = res.count;
    }

    const summary = await aggregateUserUnreadCountsByCategory(
      tx,
      params.workspaceId,
      params.userId
    );
    return {
      found: true,
      updated: updatedCount > 0,
      summary,
    };
  });
}

export async function markAllUserNotificationsReadTx(
  workspaceId: string,
  userId: string
): Promise<{ count: number; summary: UnreadCountSummary }> {
  return prisma.$transaction(async (tx) => {
    const res = await tx.notification.updateMany({
      where: {
        userId,
        workspaceId,
        read: false,
        archivedAt: null,
      },
      data: {
        read: true,
        readAt: new Date(),
      },
    });
    const summary = await aggregateUserUnreadCountsByCategory(
      tx,
      workspaceId,
      userId
    );
    return { count: res.count, summary };
  });
}

export async function archiveAllReadUserNotificationsTx(
  workspaceId: string,
  userId: string
): Promise<{ count: number; summary: UnreadCountSummary }> {
  return prisma.$transaction(async (tx) => {
    const res = await tx.notification.updateMany({
      where: {
        userId,
        workspaceId,
        read: true,
        archivedAt: null,
      },
      data: {
        archivedAt: new Date(),
      },
    });
    const summary = await aggregateUserUnreadCountsByCategory(
      tx,
      workspaceId,
      userId
    );
    return { count: res.count, summary };
  });
}

export async function deleteReadUserNotificationsTx(
  workspaceId: string,
  userId: string
): Promise<{ count: number; summary: UnreadCountSummary }> {
  return prisma.$transaction(async (tx) => {
    const res = await tx.notification.deleteMany({
      where: {
        userId,
        workspaceId,
        read: true,
        archivedAt: null,
      },
    });
    const summary = await aggregateUserUnreadCountsByCategory(
      tx,
      workspaceId,
      userId
    );
    return { count: res.count, summary };
  });
}

export async function fetchNotificationDeltaRecords(params: {
  workspaceId: string;
  userId: string;
  since?: { createdAt: Date; id: string };
  trackedIds?: string[];
  limit: number;
}): Promise<NotificationDeltaSyncResult> {
  const trackedIds = Array.from(new Set(params.trackedIds ?? [])).slice(0, 100);

  const newWhere: Prisma.NotificationWhereInput = {
    workspaceId: params.workspaceId,
    userId: params.userId,
    archivedAt: null,
    ...(params.since
      ? {
          OR: [
            { createdAt: { gt: params.since.createdAt } },
            {
              AND: [
                { createdAt: params.since.createdAt },
                trackedIds.length > 0
                  ? { id: { notIn: trackedIds } }
                  : { id: { gt: params.since.id } },
              ],
            },
          ],
        }
      : {}),
  };

  const [newRows, trackedStateRows, unreadSummary] = await Promise.all([
    prisma.notification.findMany({
      where: newWhere,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: params.limit + 1,
    }),
    trackedIds.length > 0
      ? prisma.notification.findMany({
          where: {
            workspaceId: params.workspaceId,
            userId: params.userId,
            id: { in: trackedIds },
          },
          select: {
            id: true,
            read: true,
            readAt: true,
            archivedAt: true,
          },
        })
      : Promise.resolve([]),
    aggregateUserUnreadCountsByCategory(prisma, params.workspaceId, params.userId),
  ]);

  const hasMoreNew = newRows.length > params.limit;
  const slicedNew = hasMoreNew ? newRows.slice(0, params.limit) : newRows;
  const newestRow = slicedNew[0];

  const latestCursor = newestRow
    ? encodeNotificationCursor({
        createdAt: newestRow.createdAt.toISOString(),
        id: newestRow.id,
      })
    : params.since
      ? encodeNotificationCursor({
          createdAt: params.since.createdAt.toISOString(),
          id: params.since.id,
        })
      : null;

  const stateUpdates: NotificationStateDelta[] = trackedStateRows.map((row) => ({
    id: row.id,
    read: row.read,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  }));

  return {
    newItems: slicedNew.map(mapNotificationRowToDTO),
    stateUpdates,
    latestCursor,
    unreadCount: unreadSummary.unreadCount,
    byCategory: unreadSummary.byCategory,
    hasMoreNew,
    syncedAt: new Date().toISOString(),
  };
}
