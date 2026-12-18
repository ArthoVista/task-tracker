import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyNotificationBroadcastToState,
  applyNotificationDeltaToState,
  shouldEnableNotificationRealtimeSync,
} from '../utils/notification-delta';
import { mergeUpdatedTaskPayload, upsertTasksList } from '../utils/task-merge';
import { deriveWorkspacePermissions } from '../utils/workspace-permissions';
import type { NotificationItem, Task, TeamMember } from '@/types';

const REPO_ROOT = process.cwd();

test('ToastProvider has zero circular import back to WorkspaceProvider', () => {
  const toastSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'components/providers/ToastProvider.tsx'),
    'utf8'
  );
  assert.equal(toastSrc.includes('WorkspaceProvider'), false);
});

test('shouldEnableNotificationRealtimeSync stays enabled when authenticated regardless of skipAutoFetch', () => {
  assert.equal(shouldEnableNotificationRealtimeSync(true), true);
  assert.equal(shouldEnableNotificationRealtimeSync(false), false);

  const notifHookSrc = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'features/providers/hooks/useWorkspaceNotifications.ts'
    ),
    'utf8'
  );
  assert.ok(notifHookSrc.includes('shouldEnableNotificationRealtimeSync(isAuthenticated)'));
  assert.equal(notifHookSrc.includes('!skipAutoFetch'), false);
});

test('mergeUpdatedTaskPayload preserves loaded task details across slim updates', () => {
  const existing = {
    id: 't1',
    code: 'PRJ-101',
    title: 'Old title',
    status: 'Todo',
    detailsLoaded: true,
    attachmentCount: 1,
    commentCount: 1,
    historyCount: 1,
    attachments: [{ id: 'a1', name: 'spec.pdf', size: '1 KB', type: 'pdf', uploadedAt: '2026-12-10' }],
    comments: [{ id: 'c1', authorId: 'u1', content: 'hi', createdAt: '2026-12-10' }],
    history: [{ id: 'h1', actorId: 'u1', action: 'Created', timestamp: '2026-12-10' }],
  } as unknown as Task;

  const slimIncomingSameCounts = {
    id: 't1',
    code: 'PRJ-101',
    title: 'Updated title',
    status: 'In Progress',
    detailsLoaded: false,
    attachmentCount: 1,
    commentCount: 1,
    historyCount: 1,
    attachments: [],
    comments: [],
    history: [],
  } as unknown as Task;

  const mergedSame = mergeUpdatedTaskPayload(existing, slimIncomingSameCounts);
  assert.equal(mergedSame.title, 'Updated title');
  assert.equal(mergedSame.attachments.length, 1);
  assert.equal(mergedSame.comments.length, 1);
  assert.equal(mergedSame.detailsLoaded, true);

  const slimIncomingNewHistory = {
    ...slimIncomingSameCounts,
    historyCount: 2,
  } as unknown as Task;
  const mergedNewHistory = mergeUpdatedTaskPayload(existing, slimIncomingNewHistory);
  assert.equal(mergedNewHistory.attachments.length, 1);
  assert.equal(mergedNewHistory.detailsLoaded, false);
});

test('upsertTasksList updates existing tasks and prepends new tasks cleanly', () => {
  const t1 = { id: 't1', title: 'One' } as Task;
  const t2 = { id: 't2', title: 'Two' } as Task;
  const t1Updated = { id: 't1', title: 'One Updated' } as Task;
  const t3 = { id: 't3', title: 'Three' } as Task;

  const prev = [t1, t2];
  assert.equal(upsertTasksList(prev, []), prev);

  const next = upsertTasksList(prev, [t1Updated, t3]);
  assert.deepEqual(
    next.map((t) => `${t.id}:${t.title}`),
    ['t3:Three', 't1:One Updated', 't2:Two']
  );
});

test('applyNotificationDeltaToState and applyNotificationBroadcastToState preserve reference on no-ops and apply updates', () => {
  const n1: NotificationItem = {
    id: 'n1',
    workspaceId: 'ws-1',
    title: 'Assigned',
    message: 'Task assigned',
    timestamp: '2026-12-17T08:00:00.000Z',
    read: false,
    readAt: null,
    archivedAt: null,
    link: '/dashboard/tasks',
    category: 'TASKS',
    eventType: 'TASK_ASSIGNED',
    severity: 'INFO',
  };
  const prev = [n1];

  const noOp = applyNotificationDeltaToState({
    prev,
    delta: {
      newItems: [],
      stateUpdates: [{ id: 'n1', read: false, readAt: null, archivedAt: null }],
      latestCursor: '2026-12-17T08:00:00.000Z',
      unreadCount: 1,
      byCategory: {
        GENERAL: 0,
        TASKS: 1,
        PROJECTS: 0,
        HR: 0,
        DRIVE: 0,
        ANALYTICS: 0,
        FINANCE: 0,
        SECURITY: 0,
        SYSTEM: 0,
      },
      hasMoreNew: false,
      syncedAt: '2026-12-17T08:00:00.000Z',
    },
    activeWorkspaceId: 'ws-1',
    currentUserId: 'u1',
  });
  assert.equal(noOp, prev);

  const markedRead = applyNotificationBroadcastToState(prev, {
    channel: 'arthovista_notifications_sync',
    tabId: 'tab-1',
    operation: 'MARK_READ',
    notificationIds: ['n1'],
    unreadCount: 0,
    sentAt: Date.now(),
  });
  assert.equal(markedRead[0].read, true);

  const archived = applyNotificationBroadcastToState(markedRead, {
    channel: 'arthovista_notifications_sync',
    tabId: 'tab-1',
    operation: 'ARCHIVE_ALL_READ',
    unreadCount: 0,
    sentAt: Date.now(),
  });
  assert.equal(archived.length, 0);
});

test('deriveWorkspacePermissions enforces role and permission boundaries', () => {
  const employee = {
    id: 'u-emp',
    systemRole: 'EMPLOYEE',
    isAdminRole: false,
  } as TeamMember;
  const empPerms = deriveWorkspacePermissions(
    employee,
    (p) => p === 'tasks.view' || p === 'tasks.update_status'
  );
  assert.equal(empPerms.canCreateSelfTask, true);
  assert.equal(empPerms.canCreateTask, false);
  assert.equal(empPerms.isReadOnly, false);

  const viewer = {
    id: 'u-view',
    systemRole: 'VIEWER',
    isAdminRole: false,
  } as TeamMember;
  const viewerPerms = deriveWorkspacePermissions(viewer, () => true);
  assert.equal(viewerPerms.isReadOnly, true);
  assert.equal(viewerPerms.canCreateSelfTask, false);
});
