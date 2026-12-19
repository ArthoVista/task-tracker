import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isRouteAllowedForUser } from '@/lib/auth-client';
import { resetMyNotificationPreferencesAction } from '../actions';
import {
  formatNotificationExactTime,
  formatNotificationRelativeTime,
  formatNotificationUnreadBadge,
  getSafeNotificationHref,
  NOTIFICATION_CATEGORY_META,
  NOTIFICATION_EVENT_CATALOG,
} from '../constants';
import {
  getUserNotificationPreferencesService,
  resetUserNotificationPreferencesService,
  upsertUserNotificationPreferenceService,
} from '../services/notification-preference.service';
import {
  NOTIFICATION_EVENT_TYPES,
  type NotificationCategory,
  type NotificationPreferenceScope,
  type UserNotificationPreferenceDTO,
} from '../types';
import { resolveEffectiveChannelPreference } from '../utils';

const REPO_ROOT = process.cwd();

test('Notification badge formatting (99+ cap), relative time, and safe href handling hold', () => {
  assert.equal(formatNotificationUnreadBadge(0), '0');
  assert.equal(formatNotificationUnreadBadge(7), '7');
  assert.equal(formatNotificationUnreadBadge(99), '99');
  assert.equal(formatNotificationUnreadBadge(100), '99+');
  assert.equal(formatNotificationUnreadBadge(420), '99+');

  const now = new Date('2026-12-08T12:00:00.000Z').getTime();
  assert.equal(
    formatNotificationRelativeTime('2026-12-08T11:59:45.000Z', null, now),
    'Just now'
  );
  assert.equal(
    formatNotificationRelativeTime('2026-12-08T11:45:00.000Z', null, now),
    '15m ago'
  );
  assert.equal(
    formatNotificationRelativeTime('2026-12-08T09:00:00.000Z', null, now),
    '3h ago'
  );
  assert.equal(
    formatNotificationRelativeTime('2026-12-06T12:00:00.000Z', null, now),
    '2d ago'
  );
  // Prioritizes UTC createdAt over timezone-stripped legacy timestamp
  assert.equal(
    formatNotificationRelativeTime(
      '2026-12-08T06:00:00',
      '2026-12-08T06:00:00.000Z',
      now
    ),
    '6h ago'
  );
  assert.ok(
    formatNotificationExactTime('2026-12-08T06:00:00', '2026-12-08T06:00:00.000Z').length > 0
  );
  assert.equal(formatNotificationRelativeTime('Legacy label', null, now), 'Legacy label');

  assert.equal(
    getSafeNotificationHref('/dashboard/projects/prj-1'),
    '/dashboard/projects/prj-1'
  );
  assert.equal(
    getSafeNotificationHref('https://evil.example/redirect'),
    '/dashboard/notifications'
  );
  assert.equal(getSafeNotificationHref('//evil.example'), '/dashboard/notifications');
  assert.equal(getSafeNotificationHref('/dashboard\\bad'), '/dashboard/notifications');
});

test('Preference persistence, Global > Category > Event inheritance, reset, and workspace isolation hold', async () => {
  const store: UserNotificationPreferenceDTO[] = [];

  const deps = {
    listFn: async (workspaceId: string, userId: string) =>
      store.filter((p) => p.workspaceId === workspaceId && p.userId === userId),
    upsertFn: async (params: {
      workspaceId: string;
      userId: string;
      preferenceScope: NotificationPreferenceScope;
      category: NotificationCategory;
      eventType: string;
      enabled: boolean;
      inAppEnabled: boolean;
      emailEnabled: boolean;
      whatsAppEnabled: boolean;
    }): Promise<UserNotificationPreferenceDTO> => {
      const idx = store.findIndex(
        (p) =>
          p.workspaceId === params.workspaceId &&
          p.userId === params.userId &&
          p.preferenceScope === params.preferenceScope &&
          p.category === params.category &&
          p.eventType === params.eventType
      );
      const record: UserNotificationPreferenceDTO = {
        id: idx >= 0 ? store[idx]!.id : `pref-${store.length + 1}`,
        workspaceId: params.workspaceId,
        userId: params.userId,
        preferenceScope: params.preferenceScope,
        category: params.category,
        eventType: params.eventType,
        enabled: params.enabled,
        inAppEnabled: params.inAppEnabled,
        emailEnabled: params.emailEnabled,
        whatsAppEnabled: params.whatsAppEnabled,
        createdAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T00:00:00.000Z',
      };
      if (idx >= 0) store[idx] = record;
      else store.push(record);
      return record;
    },
    resetFn: async (workspaceId: string, userId: string) => {
      let removed = 0;
      for (let i = store.length - 1; i >= 0; i -= 1) {
        if (store[i]!.workspaceId === workspaceId && store[i]!.userId === userId) {
          store.splice(i, 1);
          removed += 1;
        }
      }
      return removed;
    },
  };

  const userWs1 = { id: 'u-1', workspaceId: 'ws-1' };
  const userWs2 = { id: 'u-1', workspaceId: 'ws-2' };

  // Global rule disables EMAIL by default for u-1 in ws-1
  await upsertUserNotificationPreferenceService(
    userWs1,
    {
      preferenceScope: 'GLOBAL',
      category: 'GENERAL',
      eventType: '*',
      enabled: true,
      inAppEnabled: true,
      emailEnabled: false,
      whatsAppEnabled: false,
    },
    deps
  );

  // Category override re-enables EMAIL for HR
  await upsertUserNotificationPreferenceService(
    userWs1,
    {
      preferenceScope: 'CATEGORY',
      category: 'HR',
      eventType: '*',
      enabled: true,
      inAppEnabled: true,
      emailEnabled: true,
      whatsAppEnabled: false,
    },
    deps
  );

  // Event override disables IN_APP specifically for TASK_COMMENT_REPLY
  await upsertUserNotificationPreferenceService(
    userWs1,
    {
      preferenceScope: 'EVENT',
      category: 'TASKS',
      eventType: 'TASK_COMMENT_REPLY',
      enabled: true,
      inAppEnabled: false,
      emailEnabled: false,
      whatsAppEnabled: false,
    },
    deps
  );

  // Workspace isolation check: ws-2 sees 0 preferences
  assert.equal((await getUserNotificationPreferencesService(userWs2, deps)).length, 0);
  const ws1Prefs = await getUserNotificationPreferencesService(userWs1, deps);
  assert.equal(ws1Prefs.length, 3);

  const policy = {
    emailNotifications: true,
    deadlineReminders: true,
    commentMentions: true,
  };

  // PROJECTS inherits GLOBAL (IN_APP true, EMAIL false)
  assert.equal(
    resolveEffectiveChannelPreference({
      channel: 'IN_APP',
      category: 'PROJECTS',
      eventType: 'PROJECT_MEMBER_ADDED',
      workspacePolicy: policy,
      userPreferences: ws1Prefs,
    }).allowed,
    true
  );
  assert.equal(
    resolveEffectiveChannelPreference({
      channel: 'EMAIL',
      category: 'PROJECTS',
      eventType: 'PROJECT_MEMBER_ADDED',
      workspacePolicy: policy,
      userPreferences: ws1Prefs,
    }).allowed,
    false
  );

  // HR overrides GLOBAL EMAIL back on
  assert.equal(
    resolveEffectiveChannelPreference({
      channel: 'EMAIL',
      category: 'HR',
      eventType: 'HR_TRAINING_ASSIGNED',
      workspacePolicy: policy,
      userPreferences: ws1Prefs,
    }).allowed,
    true
  );

  // TASK_COMMENT_REPLY overrides IN_APP off while TASK_ASSIGNED stays IN_APP on
  assert.equal(
    resolveEffectiveChannelPreference({
      channel: 'IN_APP',
      category: 'TASKS',
      eventType: 'TASK_COMMENT_REPLY',
      workspacePolicy: policy,
      userPreferences: ws1Prefs,
    }).allowed,
    false
  );
  assert.equal(
    resolveEffectiveChannelPreference({
      channel: 'IN_APP',
      category: 'TASKS',
      eventType: 'TASK_ASSIGNED',
      workspacePolicy: policy,
      userPreferences: ws1Prefs,
    }).allowed,
    true
  );

  // Mandatory SECURITY alerts cannot be silenced in service or dispatcher
  await assert.rejects(
    () =>
      upsertUserNotificationPreferenceService(
        userWs1,
        {
          preferenceScope: 'CATEGORY',
          category: 'SECURITY',
          eventType: '*',
          enabled: true,
          inAppEnabled: false,
          emailEnabled: false,
          whatsAppEnabled: false,
        },
        deps
      ),
    /Mandatory Security in-app notifications cannot be disabled/
  );
  assert.equal(
    resolveEffectiveChannelPreference({
      channel: 'IN_APP',
      category: 'SECURITY',
      eventType: 'SECURITY_ALERT',
      workspacePolicy: policy,
      userPreferences: [
        {
          preferenceScope: 'GLOBAL',
          category: 'GENERAL',
          eventType: '*',
          enabled: false,
          inAppEnabled: false,
          emailEnabled: false,
          whatsAppEnabled: false,
        },
      ],
    }).allowed,
    true
  );

  // Reset removes ws-1 overrides without affecting other records
  const resetRes = await resetUserNotificationPreferencesService(userWs1, deps);
  assert.equal(resetRes.deletedCount, 3);
  assert.equal((await getUserNotificationPreferencesService(userWs1, deps)).length, 0);

  // Unauthenticated reset action returns ok: false
  const unauthReset = await resetMyNotificationPreferencesAction();
  assert.equal(unauthReset.ok, false);
});

test('Role-based accessibility grants /dashboard/notifications and /dashboard/settings/notifications to all roles', () => {
  const roles = ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE', 'VIEWER'] as const;
  for (const role of roles) {
    const member = {
      systemRole: role,
      isAdminRole: role === 'ADMIN',
      permissions: [],
    };
    assert.equal(
      isRouteAllowedForUser('/dashboard/notifications', member),
      true,
      `${role} must access /dashboard/notifications`
    );
    assert.equal(
      isRouteAllowedForUser('/dashboard/settings/notifications', member),
      true,
      `${role} must access /dashboard/settings/notifications`
    );
  }

  // Non-admin custom role without settings.view still cannot access Workspace Settings root,
  // while retaining personal Notification Preferences access
  const customEmployee = {
    systemRole: 'CUSTOM_OPS',
    isAdminRole: false,
    permissions: ['tasks.view' as const],
  };
  assert.equal(isRouteAllowedForUser('/dashboard/settings', customEmployee), false);
  assert.equal(
    isRouteAllowedForUser('/dashboard/settings/notifications', customEmployee),
    true
  );

  const sidebarSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'components/layout/Sidebar.tsx'),
    'utf8'
  );
  assert.ok(sidebarSrc.includes("href: '/dashboard/notifications'"));
  // Verified ADMIN, MANAGER, TEAM_LEAD, EMPLOYEE, VIEWER, custom all include notifItem
  const notifOccurrences = sidebarSrc.split('notifItem').length - 1;
  assert.ok(notifOccurrences >= 7, `Expected notifItem in all role menus, found ${notifOccurrences}`);
});

test('Notification Bell, Notification Centre, Preferences UI, and multi-portal headers are wired cleanly', () => {
  const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

  // Event catalog uses only real event types from NOTIFICATION_EVENT_TYPES
  const validEvents = new Set<string>(NOTIFICATION_EVENT_TYPES);
  for (const item of NOTIFICATION_EVENT_CATALOG) {
    assert.ok(
      validEvents.has(item.eventType),
      `Event catalog item ${item.eventType} must exist in NOTIFICATION_EVENT_TYPES`
    );
  }
  assert.equal(NOTIFICATION_CATEGORY_META.length, 9);

  // Bell dropdown supports mobile + desktop, safe href, mark read, view all, preferences, 99+ badge
  const dropdownSrc = read(
    'features/notifications/components/NotificationBellDropdown.tsx'
  );
  assert.ok(dropdownSrc.includes('formatNotificationUnreadBadge'));
  assert.ok(dropdownSrc.includes('getSafeNotificationHref'));
  assert.ok(dropdownSrc.includes('View all notifications'));
  assert.ok(dropdownSrc.includes('/dashboard/settings/notifications'));
  assert.ok(dropdownSrc.includes("e.key === 'Escape'"));
  assert.ok(dropdownSrc.includes('fixed inset-x-3 top-14'));
  assert.ok(dropdownSrc.includes('sm:absolute'));
  assert.ok(dropdownSrc.includes('View notification'));
  assert.ok(dropdownSrc.includes('Delete notification'));
  assert.ok(dropdownSrc.includes('NotificationDetailModal'));

  const detailModalSrc = read(
    'features/notifications/components/NotificationDetailModal.tsx'
  );
  assert.ok(detailModalSrc.includes('Notification Details'));
  assert.ok(detailModalSrc.includes('whitespace-pre-wrap'));

  const notifClientSrc = read(
    'features/notifications/components/NotificationsClient.tsx'
  );
  assert.ok(notifClientSrc.includes('Delete Read'));
  assert.ok(notifClientSrc.includes('View notification'));
  assert.ok(notifClientSrc.includes('Delete notification'));
  assert.ok(notifClientSrc.includes('NotificationDetailModal'));

  // Main Header, HR, Finance, Analytics, and Drive portals integrate shared notification bells
  const headerSrc = read('components/layout/Header.tsx');
  assert.ok(headerSrc.includes('WorkspaceNotificationBell'));

  const hrLayoutSrc = read('features/hr/components/HrLayout.tsx');
  assert.ok(hrLayoutSrc.includes('WorkspaceNotificationBell'));
  assert.ok(
    (
      read('lib/workspace-loader.ts') +
      read('lib/workspace-loader/bundle-transform.ts')
    ).includes('feeds.notificationUnreadCount')
  );

  const financeLayoutSrc = read(
    'features/finance/components/layout/FinanceLayout.tsx'
  );
  assert.ok(financeLayoutSrc.includes('PortalNotificationBell'));
  assert.equal(financeLayoutSrc.includes('useWorkspace('), false);

  const analyticsLayoutSrc = read(
    'features/business-analytics/components/AnalyticsPortalLayout.tsx'
  );
  assert.ok(analyticsLayoutSrc.includes('PortalNotificationBell'));
  assert.equal(analyticsLayoutSrc.includes('useWorkspace('), false);

  const driveLayoutSrc = read(
    'features/drive-management/components/DrivePortalLayout.tsx'
  );
  assert.ok(driveLayoutSrc.includes('PortalNotificationBell'));

  // Preferences page and settings/profile links exist
  const prefClientSrc = read(
    'features/notifications/components/NotificationPreferencesClient.tsx'
  );
  assert.ok(prefClientSrc.includes('getMyNotificationPreferencesAction'));
  assert.ok(prefClientSrc.includes('upsertMyNotificationPreferenceAction'));
  assert.ok(prefClientSrc.includes('resetMyNotificationPreferencesAction'));
  assert.ok(read('app/dashboard/settings/notifications/page.tsx').includes('NotificationPreferencesClient'));
  assert.ok(read('features/settings/components/SettingsClient.tsx').includes('/dashboard/settings/notifications'));
  assert.ok(read('features/profile/components/ProfileClient.tsx').includes('/dashboard/settings/notifications'));

  // Strict cron pause verification
  assert.ok(read('app/api/cron/finance-reminders/route.ts').includes("status: 'PAUSED'"));
  assert.ok(read('app/api/cron/analytics-reports/route.ts').includes("status: 'PAUSED'"));

  // SSR loader hydrates UTC createdAt on NotificationItem to avoid timezone drift
  const sqlFeedsSrc = read('lib/workspace-loader/sql-feeds.ts');
  const hydratorsSrc = read('lib/workspace-loader/hydrators.ts');
  assert.ok(sqlFeedsSrc.includes('to_char(n."createdAt"'));
  assert.ok(hydratorsSrc.includes('createdAt:'));
});
