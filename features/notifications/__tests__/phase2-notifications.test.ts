import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  archiveAllReadNotificationsAction,
  archiveNotificationAction,
  deleteNotificationAction,
  deleteReadNotificationsAction,
  getNotificationFeedAction,
  getUnreadNotificationCountAction,
  getUnreadNotificationSummaryAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  markNotificationUnreadAction,
  restoreNotificationAction,
} from '../actions';
import {
  buildNotificationFeedWhere,
  buildSeekCursorCondition,
} from '../repositories/notification.repository';
import {
  notificationFeedQuerySchema,
  notificationIdSchema,
} from '../schemas';
import {
  archiveAllReadNotificationsService,
  archiveNotificationService,
  deleteNotificationService,
  deleteReadNotificationsService,
  getNotificationFeedService,
  markAllNotificationsReadService,
  markNotificationReadService,
  markNotificationUnreadService,
  restoreNotificationService,
} from '../services/notification-feed.service';
import { getUnreadNotificationSummaryService } from '../services/notification-unread.service';
import type {
  NotificationCategory,
  NotificationFeedPageResult,
  NotificationRecordDTO,
  NotificationSeverity,
  UnreadCountSummary,
} from '../types';
import {
  createEmptyCategoryUnreadMap,
  decodeNotificationCursor,
  encodeNotificationCursor,
  summarizeCategoryUnreadRows,
} from '../utils';

const REPO_ROOT = process.cwd();

interface InMemoryNotificationRow {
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
}

function toDTO(row: InMemoryNotificationRow): NotificationRecordDTO {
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

function createInMemoryStore(seed: InMemoryNotificationRow[]) {
  const rows = seed.map((r) => ({ ...r }));

  const computeUnreadSummary = (
    workspaceId: string,
    userId: string
  ): UnreadCountSummary => {
    const grouped = new Map<NotificationCategory, number>();
    for (const row of rows) {
      if (
        row.workspaceId === workspaceId &&
        row.userId === userId &&
        !row.read &&
        row.archivedAt === null
      ) {
        grouped.set(row.category, (grouped.get(row.category) ?? 0) + 1);
      }
    }
    return summarizeCategoryUnreadRows(
      Array.from(grouped.entries()).map(([category, count]) => ({
        category,
        count,
      }))
    );
  };

  const fetchFeedPageFn = async (params: {
    workspaceId: string;
    userId: string;
    cursor?: { createdAt: Date; id: string };
    limit: number;
    status: 'ALL' | 'UNREAD' | 'READ' | 'ARCHIVED';
    category?: NotificationCategory;
    severity?: NotificationSeverity;
    search?: string;
    sort: 'newest' | 'oldest';
  }): Promise<NotificationFeedPageResult> => {
    const searchLower = params.search?.trim().toLowerCase() || '';

    const matching = rows.filter((r) => {
      if (r.workspaceId !== params.workspaceId || r.userId !== params.userId) {
        return false;
      }
      if (params.status === 'ARCHIVED') {
        if (r.archivedAt === null) return false;
      } else {
        if (r.archivedAt !== null) return false;
        if (params.status === 'UNREAD' && r.read) return false;
        if (params.status === 'READ' && !r.read) return false;
      }
      if (params.category && r.category !== params.category) return false;
      if (params.severity && r.severity !== params.severity) return false;
      if (searchLower) {
        const hay = `${r.title} ${r.message}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    matching.sort((a, b) => {
      const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
      const cmp = timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
      return params.sort === 'oldest' ? cmp : -cmp;
    });

    const totalCount = matching.length;
    const seekFiltered = params.cursor
      ? matching.filter((r) => {
          const cTime = params.cursor!.createdAt.getTime();
          const rTime = r.createdAt.getTime();
          if (params.sort === 'oldest') {
            return (
              rTime > cTime || (rTime === cTime && r.id > params.cursor!.id)
            );
          }
          return rTime < cTime || (rTime === cTime && r.id < params.cursor!.id);
        })
      : matching;

    const hasMore = seekFiltered.length > params.limit;
    const sliced = seekFiltered.slice(0, params.limit);
    const last = sliced[sliced.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeNotificationCursor({
            createdAt: last.createdAt.toISOString(),
            id: last.id,
          })
        : null;

    const summary = computeUnreadSummary(params.workspaceId, params.userId);
    return {
      items: sliced.map(toDTO),
      nextCursor,
      hasMore,
      totalCount,
      unreadCount: summary.unreadCount,
      byCategory: summary.byCategory,
    };
  };

  const mutateOwnedFn = async (params: {
    workspaceId: string;
    userId: string;
    notificationId: string;
    operation: 'MARK_READ' | 'MARK_UNREAD' | 'ARCHIVE' | 'RESTORE' | 'DELETE';
  }) => {
    const idx = rows.findIndex(
      (r) =>
        r.id === params.notificationId &&
        r.userId === params.userId &&
        r.workspaceId === params.workspaceId
    );
    if (idx < 0) {
      return { found: false as const };
    }
    const target = rows[idx]!;

    let updated = false;
    const now = new Date();
    if (params.operation === 'MARK_READ' && !target.read) {
      target.read = true;
      target.readAt = now;
      updated = true;
    } else if (params.operation === 'MARK_UNREAD' && target.read) {
      target.read = false;
      target.readAt = null;
      updated = true;
    } else if (params.operation === 'ARCHIVE' && target.archivedAt === null) {
      target.archivedAt = now;
      updated = true;
    } else if (params.operation === 'RESTORE' && target.archivedAt !== null) {
      target.archivedAt = null;
      updated = true;
    } else if (params.operation === 'DELETE') {
      rows.splice(idx, 1);
      updated = true;
    }

    return {
      found: true as const,
      updated,
      summary: computeUnreadSummary(params.workspaceId, params.userId),
    };
  };

  const markAllReadFn = async (workspaceId: string, userId: string) => {
    let count = 0;
    const now = new Date();
    for (const row of rows) {
      if (
        row.workspaceId === workspaceId &&
        row.userId === userId &&
        !row.read &&
        row.archivedAt === null
      ) {
        row.read = true;
        row.readAt = now;
        count += 1;
      }
    }
    return { count, summary: computeUnreadSummary(workspaceId, userId) };
  };

  const archiveAllReadFn = async (workspaceId: string, userId: string) => {
    let count = 0;
    const now = new Date();
    for (const row of rows) {
      if (
        row.workspaceId === workspaceId &&
        row.userId === userId &&
        row.read &&
        row.archivedAt === null
      ) {
        row.archivedAt = now;
        count += 1;
      }
    }
    return { count, summary: computeUnreadSummary(workspaceId, userId) };
  };

  const deleteReadFn = async (workspaceId: string, userId: string) => {
    let count = 0;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i]!;
      if (
        row.workspaceId === workspaceId &&
        row.userId === userId &&
        row.read &&
        row.archivedAt === null
      ) {
        rows.splice(i, 1);
        count += 1;
      }
    }
    return { count, summary: computeUnreadSummary(workspaceId, userId) };
  };

  const aggregateUnreadFn = async (workspaceId: string, userId: string) =>
    computeUnreadSummary(workspaceId, userId);

  return {
    rows,
    deps: {
      fetchFeedPageFn,
      mutateOwnedFn,
      markAllReadFn,
      archiveAllReadFn,
      deleteReadFn,
      aggregateUnreadFn,
    },
  };
}

function makeSeedRows(): InMemoryNotificationRow[] {
  const t1 = new Date('2026-12-08T08:00:00.000Z');
  const tSame = new Date('2026-12-08T09:00:00.000Z'); // shared timestamp across 3 rows
  const t3 = new Date('2026-12-08T10:00:00.000Z');

  return [
    {
      id: 'n-1',
      workspaceId: 'ws-a',
      userId: 'user-a',
      actorId: 'admin-1',
      category: 'TASKS',
      eventType: 'TASK_ASSIGNED',
      severity: 'INFO',
      title: 'Task assigned AV-1',
      message: 'First notification',
      timestamp: 'Just now',
      read: false,
      readAt: null,
      archivedAt: null,
      link: '/dashboard/tasks',
      targetId: 't-1',
      targetType: 'task',
      metadataJson: '{}',
      createdAt: t1,
    },
    {
      id: 'n-2',
      workspaceId: 'ws-a',
      userId: 'user-a',
      actorId: 'admin-1',
      category: 'HR',
      eventType: 'HR_DOCUMENT_EXPIRY_REMINDER',
      severity: 'WARNING',
      title: 'Passport renewal required',
      message: 'Document expires soon',
      timestamp: 'Just now',
      read: false,
      readAt: null,
      archivedAt: null,
      link: '/dashboard/my-documents',
      targetId: 'doc-1',
      targetType: 'employee_document',
      metadataJson: '{}',
      createdAt: tSame,
    },
    {
      id: 'n-3',
      workspaceId: 'ws-a',
      userId: 'user-a',
      actorId: 'admin-1',
      category: 'PROJECTS',
      eventType: 'PROJECT_MEMBER_ADDED',
      severity: 'INFO',
      title: 'Added to project PRJ-2',
      message: 'Welcome to PRJ-2',
      timestamp: 'Just now',
      read: true,
      readAt: tSame,
      archivedAt: null,
      link: '/dashboard/projects/p2',
      targetId: 'p-2',
      targetType: 'project',
      metadataJson: '{}',
      createdAt: tSame,
    },
    {
      id: 'n-4',
      workspaceId: 'ws-a',
      userId: 'user-a',
      actorId: 'admin-1',
      category: 'HR',
      eventType: 'HR_TRAINING_OVERDUE',
      severity: 'URGENT',
      title: 'Overdue compliance training',
      message: 'Finish today',
      timestamp: 'Just now',
      read: false,
      readAt: null,
      archivedAt: null,
      link: '/dashboard/my-training',
      targetId: 'tr-1',
      targetType: 'TRAINING_ASSIGNMENT',
      metadataJson: '{}',
      createdAt: tSame,
    },
    {
      id: 'n-5',
      workspaceId: 'ws-a',
      userId: 'user-a',
      actorId: 'admin-1',
      category: 'DRIVE',
      eventType: 'DRIVE_ACCESS_REQUEST_DECISION',
      severity: 'SUCCESS',
      title: 'Drive request approved',
      message: 'Folder access granted',
      timestamp: 'Just now',
      read: true,
      readAt: t3,
      archivedAt: null,
      link: '/dashboard/my-drive/requests',
      targetId: 'req-1',
      targetType: 'drive_access_request',
      metadataJson: '{}',
      createdAt: t3,
    },
    {
      id: 'n-archived-unread',
      workspaceId: 'ws-a',
      userId: 'user-a',
      actorId: 'admin-1',
      category: 'TASKS',
      eventType: 'TASK_ASSIGNED',
      severity: 'INFO',
      title: 'Archived unread task',
      message: 'Hidden from default feed',
      timestamp: 'Just now',
      read: false,
      readAt: null,
      archivedAt: t3,
      link: '/dashboard/tasks',
      targetId: 't-arch',
      targetType: 'task',
      metadataJson: '{}',
      createdAt: t3,
    },
    {
      id: 'n-user-b',
      workspaceId: 'ws-a',
      userId: 'user-b',
      actorId: 'admin-1',
      category: 'TASKS',
      eventType: 'TASK_ASSIGNED',
      severity: 'INFO',
      title: 'User B private alert',
      message: 'Only for User B',
      timestamp: 'Just now',
      read: false,
      readAt: null,
      archivedAt: null,
      link: '/dashboard/tasks',
      targetId: 't-b',
      targetType: 'task',
      metadataJson: '{}',
      createdAt: t3,
    },
    {
      id: 'n-ws-b',
      workspaceId: 'ws-b',
      userId: 'user-a',
      actorId: 'admin-2',
      category: 'TASKS',
      eventType: 'TASK_ASSIGNED',
      severity: 'INFO',
      title: 'Workspace B isolation test',
      message: 'Only in ws-b',
      timestamp: 'Just now',
      read: false,
      readAt: null,
      archivedAt: null,
      link: '/dashboard/tasks',
      targetId: 't-wsb',
      targetType: 'task',
      metadataJson: '{}',
      createdAt: t3,
    },
  ];
}

test('User A cannot access or mutate User B notifications and Workspace A is isolated from Workspace B', async () => {
  const { deps } = createInMemoryStore(makeSeedRows());
  const userA = { id: 'user-a', workspaceId: 'ws-a' };

  const feedA = await getNotificationFeedService(
    userA,
    { limit: 50, status: 'ALL', sort: 'newest' },
    deps
  );

  const returnedIds = feedA.items.map((i) => i.id);
  assert.equal(returnedIds.includes('n-user-b'), false);
  assert.equal(returnedIds.includes('n-ws-b'), false);
  assert.equal(returnedIds.includes('n-archived-unread'), false);
  assert.deepEqual(returnedIds.sort(), ['n-1', 'n-2', 'n-3', 'n-4', 'n-5']);

  // Attempting to read/mark/archive/restore User B or Workspace B notification fails with 404
  await assert.rejects(
    () => markNotificationReadService(userA, 'n-user-b', deps),
    /Notification not found/
  );
  await assert.rejects(
    () => markNotificationUnreadService(userA, 'n-user-b', deps),
    /Notification not found/
  );
  await assert.rejects(
    () => archiveNotificationService(userA, 'n-ws-b', deps),
    /Notification not found/
  );
  await assert.rejects(
    () => restoreNotificationService(userA, 'n-ws-b', deps),
    /Notification not found/
  );

  // Prisma where-clause builder always enforces both workspaceId and userId
  const where = buildNotificationFeedWhere({
    workspaceId: 'ws-a',
    userId: 'user-a',
    status: 'ALL',
  });
  assert.equal(where.workspaceId, 'ws-a');
  assert.equal(where.userId, 'user-a');
  assert.equal(where.archivedAt, null);
});

test('Feed filters support ALL, UNREAD, READ, ARCHIVED, category, severity, and search accurately', async () => {
  const { deps } = createInMemoryStore(makeSeedRows());
  const userA = { id: 'user-a', workspaceId: 'ws-a' };

  // Archived excluded from default ALL, UNREAD, READ; included only in ARCHIVED
  const unreadRes = await getNotificationFeedService(
    userA,
    { limit: 20, status: 'UNREAD', sort: 'newest' },
    deps
  );
  assert.deepEqual(
    unreadRes.items.map((i) => i.id).sort(),
    ['n-1', 'n-2', 'n-4']
  );

  const readRes = await getNotificationFeedService(
    userA,
    { limit: 20, status: 'READ', sort: 'newest' },
    deps
  );
  assert.deepEqual(
    readRes.items.map((i) => i.id).sort(),
    ['n-3', 'n-5']
  );

  const archivedRes = await getNotificationFeedService(
    userA,
    { limit: 20, status: 'ARCHIVED', sort: 'newest' },
    deps
  );
  assert.deepEqual(
    archivedRes.items.map((i) => i.id),
    ['n-archived-unread']
  );

  // Category & severity filters
  const hrUrgent = await getNotificationFeedService(
    userA,
    {
      limit: 20,
      status: 'ALL',
      category: 'HR',
      severity: 'URGENT',
      sort: 'newest',
    },
    deps
  );
  assert.deepEqual(
    hrUrgent.items.map((i) => i.id),
    ['n-4']
  );

  // Search filter
  const searchRes = await getNotificationFeedService(
    userA,
    { limit: 20, status: 'ALL', search: 'passport', sort: 'newest' },
    deps
  );
  assert.deepEqual(
    searchRes.items.map((i) => i.id),
    ['n-2']
  );

  // Verify Prisma repository filter construction
  assert.deepEqual(
    buildNotificationFeedWhere({
      workspaceId: 'ws-1',
      userId: 'u-1',
      status: 'UNREAD',
    }),
    { workspaceId: 'ws-1', userId: 'u-1', archivedAt: null, read: false }
  );
  assert.deepEqual(
    buildNotificationFeedWhere({
      workspaceId: 'ws-1',
      userId: 'u-1',
      status: 'READ',
    }),
    { workspaceId: 'ws-1', userId: 'u-1', archivedAt: null, read: true }
  );
  assert.deepEqual(
    buildNotificationFeedWhere({
      workspaceId: 'ws-1',
      userId: 'u-1',
      status: 'ARCHIVED',
    }),
    { workspaceId: 'ws-1', userId: 'u-1', archivedAt: { not: null } }
  );
});

test('Cursor pagination traverses all records without duplicates or skips even on identical timestamps', async () => {
  const { deps } = createInMemoryStore(makeSeedRows());
  const userA = { id: 'user-a', workspaceId: 'ws-a' };

  // Paginate newest-first across 5 items with limit 2 (n-2, n-3, n-4 share identical createdAt!)
  const collectedNewest: string[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 5; i += 1) {
    const page = await getNotificationFeedService(
      userA,
      { cursor, limit: 2, status: 'ALL', sort: 'newest' },
      deps
    );
    collectedNewest.push(...page.items.map((item) => item.id));
    if (!page.hasMore) {
      assert.equal(page.nextCursor, null);
      break;
    }
    assert.ok(page.nextCursor);
    cursor = page.nextCursor;
  }

  assert.deepEqual(collectedNewest, ['n-5', 'n-4', 'n-3', 'n-2', 'n-1']);
  assert.equal(new Set(collectedNewest).size, 5);

  // Paginate oldest-first across same set
  const collectedOldest: string[] = [];
  cursor = undefined;
  for (let i = 0; i < 5; i += 1) {
    const page = await getNotificationFeedService(
      userA,
      { cursor, limit: 2, status: 'ALL', sort: 'oldest' },
      deps
    );
    collectedOldest.push(...page.items.map((item) => item.id));
    if (!page.hasMore) break;
    cursor = page.nextCursor ?? undefined;
  }

  assert.deepEqual(collectedOldest, ['n-1', 'n-2', 'n-3', 'n-4', 'n-5']);

  // Verify seek condition helper shapes for Prisma
  const cDate = new Date('2026-12-08T09:00:00.000Z');
  const newestSeek = buildSeekCursorCondition({ createdAt: cDate, id: 'n-3' }, 'newest');
  assert.ok(Array.isArray(newestSeek.OR));
  const oldestSeek = buildSeekCursorCondition({ createdAt: cDate, id: 'n-3' }, 'oldest');
  assert.ok(Array.isArray(oldestSeek.OR));
});

test('Unread count summary, mark read/unread, mark all read, archive, restore, and archive all read keep counts consistent', async () => {
  const { deps } = createInMemoryStore(makeSeedRows());
  const userA = { id: 'user-a', workspaceId: 'ws-a' };

  // Initial: 3 non-archived unread (n-1 TASKS, n-2 HR, n-4 HR) — n-archived-unread is excluded!
  const initialSummary = await getUnreadNotificationSummaryService(userA, deps);
  assert.equal(initialSummary.unreadCount, 3);
  assert.equal(initialSummary.byCategory.TASKS, 1);
  assert.equal(initialSummary.byCategory.HR, 2);
  assert.equal(initialSummary.byCategory.PROJECTS, 0);

  // Mark one HR notification read -> unread drops from 3 to 2 (HR: 1)
  const readOne = await markNotificationReadService(userA, 'n-2', deps);
  assert.equal(readOne.updated, true);
  assert.equal(readOne.unreadCount, 2);
  assert.equal(readOne.byCategory.HR, 1);

  // Mark it back unread -> unread rises back to 3 (HR: 2)
  const unreadOne = await markNotificationUnreadService(userA, 'n-2', deps);
  assert.equal(unreadOne.updated, true);
  assert.equal(unreadOne.unreadCount, 3);
  assert.equal(unreadOne.byCategory.HR, 2);

  // Archive an unread notification -> immediately excluded from unread counts (drops 3 -> 2)
  const archUnread = await archiveNotificationService(userA, 'n-1', deps);
  assert.equal(archUnread.updated, true);
  assert.equal(archUnread.unreadCount, 2);
  assert.equal(archUnread.byCategory.TASKS, 0);

  // Restore it -> comes back as unread (rises 2 -> 3)
  const restored = await restoreNotificationService(userA, 'n-1', deps);
  assert.equal(restored.updated, true);
  assert.equal(restored.unreadCount, 3);
  assert.equal(restored.byCategory.TASKS, 1);

  // Archive all read notifications -> unread count remains 3, read items (n-3, n-5) move to ARCHIVED
  const archRead = await archiveAllReadNotificationsService(userA, deps);
  assert.equal(archRead.count, 2);
  assert.equal(archRead.unreadCount, 3);

  const archivedFeed = await getNotificationFeedService(
    userA,
    { limit: 20, status: 'ARCHIVED', sort: 'newest' },
    deps
  );
  assert.deepEqual(
    archivedFeed.items.map((i) => i.id).sort(),
    ['n-3', 'n-5', 'n-archived-unread']
  );

  // Mark all remaining active notifications read -> unread drops to 0
  const allRead = await markAllNotificationsReadService(userA, deps);
  assert.equal(allRead.count, 3);
  assert.equal(allRead.unreadCount, 0);
  assert.deepEqual(allRead.byCategory, createEmptyCategoryUnreadMap());
});

test('Invalid inputs, malformed cursors, and unauthenticated requests are rejected', async () => {
  const { deps } = createInMemoryStore(makeSeedRows());
  const userA = { id: 'user-a', workspaceId: 'ws-a' };

  assert.equal(decodeNotificationCursor('not-valid-base64!!!').ok, false);
  assert.equal(
    decodeNotificationCursor(
      Buffer.from(JSON.stringify({ c: 'not-a-date', i: 'id-1' })).toString(
        'base64url'
      )
    ).ok,
    false
  );

  await assert.rejects(
    () =>
      getNotificationFeedService(
        userA,
        { cursor: 'tampered-cursor', limit: 20, status: 'ALL', sort: 'newest' },
        deps
      ),
    /Invalid pagination cursor/
  );

  assert.equal(notificationFeedQuerySchema.safeParse({ limit: 0 }).success, false);
  assert.equal(notificationFeedQuerySchema.safeParse({ limit: 500 }).success, false);
  assert.equal(
    notificationFeedQuerySchema.safeParse({ status: 'UNKNOWN' }).success,
    false
  );
  assert.equal(notificationIdSchema.safeParse('').success, false);

  // Unauthenticated calls to every Phase 2 Server Action return ok: false
  const results = await Promise.all([
    getNotificationFeedAction({}),
    getUnreadNotificationSummaryAction(),
    getUnreadNotificationCountAction(),
    markNotificationReadAction('n-1'),
    markNotificationUnreadAction('n-1'),
    markAllNotificationsReadAction(),
    archiveNotificationAction('n-1'),
    restoreNotificationAction('n-1'),
    archiveAllReadNotificationsAction(),
    deleteNotificationAction('n-1'),
    deleteReadNotificationsAction(),
  ]);
  for (const res of results) {
    assert.equal(res.ok, false);
  }
});

test('Existing dashboard consumers preserve links, accurate unread count wiring, and PAUSED cron constraints', () => {
  const loaderSrc =
    fs.readFileSync(path.join(REPO_ROOT, 'lib/workspace-loader.ts'), 'utf8') +
    '\n' +
    fs.readFileSync(
      path.join(REPO_ROOT, 'lib/workspace-loader/sql-feeds.ts'),
      'utf8'
    );
  assert.ok(loaderSrc.includes('notificationUnreadCount'));
  assert.ok(loaderSrc.includes('nu."archivedAt" IS NULL'));

  const providerSrc =
    fs.readFileSync(
      path.join(REPO_ROOT, 'features/providers/components/WorkspaceProvider.tsx'),
      'utf8'
    ) +
    '\n' +
    fs.readFileSync(
      path.join(REPO_ROOT, 'features/providers/hooks/useWorkspaceNotifications.ts'),
      'utf8'
    );
  assert.ok(providerSrc.includes('unreadNotificationCount'));
  assert.ok(providerSrc.includes('markNotificationUnreadAction'));
  assert.ok(providerSrc.includes('archiveNotificationAction'));
  assert.ok(providerSrc.includes('restoreNotificationAction'));
  assert.ok(providerSrc.includes('archiveAllReadNotificationsAction'));
  assert.ok(providerSrc.includes('deleteNotificationAction'));
  assert.ok(providerSrc.includes('deleteReadNotificationsAction'));

  const headerSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'components/layout/Header.tsx'),
    'utf8'
  );
  const wsBellSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'features/notifications/components/WorkspaceNotificationBell.tsx'),
    'utf8'
  );
  assert.ok(headerSrc.includes('WorkspaceNotificationBell'));
  assert.ok(wsBellSrc.includes('unreadNotificationCount'));

  const sidebarSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'components/layout/Sidebar.tsx'),
    'utf8'
  );
  assert.ok(sidebarSrc.includes('unreadNotificationCount'));

  const clientSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'features/notifications/components/NotificationsClient.tsx'),
    'utf8'
  );
  assert.ok(clientSrc.includes('getNotificationFeedAction'));
  assert.ok(clientSrc.includes('getSafeNotificationHref'));
  assert.ok(clientSrc.includes("trimmed.startsWith('//')"));

  const finCron = fs.readFileSync(
    path.join(REPO_ROOT, 'app/api/cron/finance-reminders/route.ts'),
    'utf8'
  );
  const anaCron = fs.readFileSync(
    path.join(REPO_ROOT, 'app/api/cron/analytics-reports/route.ts'),
    'utf8'
  );
  assert.ok(finCron.includes("status: 'PAUSED'"));
  assert.ok(anaCron.includes("status: 'PAUSED'"));
});

test('Delete single notification and delete read notifications enforce isolation and update unread counts', async () => {
  const { rows, deps } = createInMemoryStore(makeSeedRows());
  const userA = { id: 'user-a', workspaceId: 'ws-a' };

  // User A cannot delete User B or Workspace B notifications
  await assert.rejects(
    () => deleteNotificationService(userA, 'n-user-b', deps),
    /Notification not found/
  );
  await assert.rejects(
    () => deleteNotificationService(userA, 'n-ws-b', deps),
    /Notification not found/
  );

  // Deleting an unread notification decrements unreadCount (3 -> 2) and removes only that row
  const delUnread = await deleteNotificationService(userA, 'n-1', deps);
  assert.equal(delUnread.updated, true);
  assert.equal(delUnread.unreadCount, 2);
  assert.equal(delUnread.byCategory.TASKS, 0);
  assert.equal(rows.some((r) => r.id === 'n-1'), false);

  // Deleting active read notifications removes n-3 and n-5 while preserving unread, archived, and other users
  const delRead = await deleteReadNotificationsService(userA, deps);
  assert.equal(delRead.count, 2);
  assert.equal(delRead.unreadCount, 2);
  assert.equal(rows.some((r) => r.id === 'n-3'), false);
  assert.equal(rows.some((r) => r.id === 'n-5'), false);
  assert.equal(rows.some((r) => r.id === 'n-2'), true);
  assert.equal(rows.some((r) => r.id === 'n-4'), true);
  assert.equal(rows.some((r) => r.id === 'n-archived-unread'), true);
  assert.equal(rows.some((r) => r.id === 'n-user-b'), true);
  assert.equal(rows.some((r) => r.id === 'n-ws-b'), true);
});
