'use client';

import type { ActionResult } from '@/types';
import { syncNotificationDeltaAction } from '../actions/notification.actions';
import type {
  NotificationBroadcastMessage,
  NotificationBroadcastOperation,
  NotificationCategory,
  NotificationDeltaSyncResult,
  NotificationRecordDTO,
  NotificationSyncConnectionState,
} from '../types';
import {
  applyDeltaToNotificationList,
  buildSanitizedBroadcastMessage,
  computeExponentialBackoffMs,
  computePollDelayWithJitter,
  createEmptyCategoryUnreadMap,
  deriveLatestCursorFromItems,
  NOTIFICATION_BROADCAST_CHANNEL_NAME,
  NOTIFICATION_POLL_BASE_MS,
  NOTIFICATION_POLL_MAX_BACKOFF_MS,
  NOTIFICATION_REFRESH_COALESCE_MS,
  parseSanitizedBroadcastMessage,
} from '../utils';

export interface NotificationRealtimeSnapshot {
  items: NotificationRecordDTO[];
  unreadCount: number;
  byCategory: Record<NotificationCategory, number>;
  latestCursor: string | null;
  connectionState: NotificationSyncConnectionState;
  lastSyncedAt: string | null;
  lastError: string | null;
  lastDelta: NotificationDeltaSyncResult | null;
  lastBroadcast: NotificationBroadcastMessage | null;
  consecutiveFailures: number;
}

export type NotificationRealtimeListener = (
  snapshot: NotificationRealtimeSnapshot
) => void;

export interface NotificationRealtimeEnvironment {
  fetchDelta: (input: {
    sinceCursor?: string;
    trackedIds?: string[];
    limit?: number;
  }) => Promise<ActionResult<NotificationDeltaSyncResult>>;
  isDocumentVisible: () => boolean;
  isNavigatorOnline: () => boolean;
  onVisibilityChange?: (cb: () => void) => () => void;
  onWindowFocus?: (cb: () => void) => () => void;
  onOnlineChange?: (cb: (online: boolean) => void) => () => void;
  createBroadcastChannel?: (name: string) => {
    postMessage: (msg: unknown) => void;
    close: () => void;
    onmessage: ((event: MessageEvent) => void) | null;
  } | null;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
  now?: () => number;
  random?: () => number;
  basePollMs?: number;
  maxBackoffMs?: number;
  coalesceMs?: number;
}

function createDefaultBrowserEnvironment(): NotificationRealtimeEnvironment {
  return {
    fetchDelta: (input) => syncNotificationDeltaAction(input),
    isDocumentVisible: () =>
      typeof document === 'undefined'
        ? true
        : document.visibilityState !== 'hidden',
    isNavigatorOnline: () =>
      typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    onVisibilityChange: (cb) => {
      if (typeof document === 'undefined') return () => {};
      document.addEventListener('visibilitychange', cb);
      return () => document.removeEventListener('visibilitychange', cb);
    },
    onWindowFocus: (cb) => {
      if (typeof window === 'undefined') return () => {};
      window.addEventListener('focus', cb);
      return () => window.removeEventListener('focus', cb);
    },
    onOnlineChange: (cb) => {
      if (typeof window === 'undefined') return () => {};
      const handleOnline = () => cb(true);
      const handleOffline = () => cb(false);
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      };
    },
    createBroadcastChannel: (name) => {
      if (typeof BroadcastChannel === 'undefined') return null;
      try {
        return new BroadcastChannel(name);
      } catch {
        return null;
      }
    },
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle),
    now: () => Date.now(),
    random: () => Math.random(),
  };
}

function generateTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 16);
  }
  return `tab-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Shared client notification synchronization engine combining:
 * - Visibility- & connectivity-aware delta polling with jitter + backoff
 * - Request deduplication & overlap prevention
 * - Safe same-origin BroadcastChannel cross-tab synchronization
 */
export class NotificationRealtimeEngine {
  private readonly env: NotificationRealtimeEnvironment;
  private readonly tabId: string;
  private readonly basePollMs: number;
  private readonly maxBackoffMs: number;
  private readonly coalesceMs: number;

  private listeners = new Set<NotificationRealtimeListener>();
  private trackedIdGroups = new Map<string, string[]>();
  private cleanups: Array<() => void> = [];
  private timerHandle: ReturnType<typeof setTimeout> | null = null;
  private broadcastChannel: {
    postMessage: (msg: unknown) => void;
    close: () => void;
    onmessage: ((event: MessageEvent) => void) | null;
  } | null = null;

  private started = false;
  private inflightSync: Promise<NotificationDeltaSyncResult | null> | null = null;
  private pendingForcedRefresh = false;
  private lastSyncCompletedAtMs = 0;

  private snapshot: NotificationRealtimeSnapshot = {
    items: [],
    unreadCount: 0,
    byCategory: createEmptyCategoryUnreadMap(),
    latestCursor: null,
    connectionState: 'idle',
    lastSyncedAt: null,
    lastError: null,
    lastDelta: null,
    lastBroadcast: null,
    consecutiveFailures: 0,
  };

  constructor(customEnv?: Partial<NotificationRealtimeEnvironment>) {
    const defaults = createDefaultBrowserEnvironment();
    this.env = { ...defaults, ...customEnv };
    this.tabId = generateTabId();
    this.basePollMs = this.env.basePollMs ?? NOTIFICATION_POLL_BASE_MS;
    this.maxBackoffMs = this.env.maxBackoffMs ?? NOTIFICATION_POLL_MAX_BACKOFF_MS;
    this.coalesceMs = this.env.coalesceMs ?? NOTIFICATION_REFRESH_COALESCE_MS;
  }

  getTabId(): string {
    return this.tabId;
  }

  getSnapshot(): NotificationRealtimeSnapshot {
    return this.snapshot;
  }

  seedInitialState(params: {
    items?: NotificationRecordDTO[];
    unreadCount?: number;
  }) {
    const nextItems =
      params.items && this.snapshot.items.length === 0
        ? params.items.slice(0, 40)
        : this.snapshot.items;
    const derivedCursor =
      this.snapshot.latestCursor ?? deriveLatestCursorFromItems(nextItems);
    const nextUnread =
      typeof params.unreadCount === 'number' && !this.snapshot.lastSyncedAt
        ? Math.max(0, params.unreadCount)
        : this.snapshot.unreadCount;

    this.snapshot = {
      ...this.snapshot,
      items: nextItems,
      unreadCount: nextUnread,
      latestCursor: derivedCursor,
    };
  }

  registerTrackedIds(subscriberKey: string, ids: string[]) {
    if (ids.length === 0) {
      this.trackedIdGroups.delete(subscriberKey);
      return;
    }
    this.trackedIdGroups.set(subscriberKey, ids.slice(0, 80));
  }

  subscribe(listener: NotificationRealtimeListener): () => void {
    this.listeners.add(listener);
    if (!this.started) {
      this.start();
    }
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stop();
      }
    };
  }

  private emit() {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private setState(partial: Partial<NotificationRealtimeSnapshot>) {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
    };
    this.emit();
  }

  private clearScheduledPoll() {
    if (this.timerHandle !== null) {
      this.env.clearTimer?.(this.timerHandle);
      this.timerHandle = null;
    }
  }

  private scheduleNextPoll() {
    this.clearScheduledPoll();
    if (!this.started) return;

    if (!this.env.isNavigatorOnline()) {
      if (this.snapshot.connectionState !== 'offline') {
        this.setState({ connectionState: 'offline' });
      }
      return;
    }

    if (!this.env.isDocumentVisible()) {
      if (this.snapshot.connectionState !== 'paused') {
        this.setState({ connectionState: 'paused' });
      }
      return;
    }

    const rand = this.env.random ?? Math.random;
    const delayMs =
      this.snapshot.consecutiveFailures > 0
        ? computeExponentialBackoffMs(
            this.snapshot.consecutiveFailures,
            this.basePollMs,
            this.maxBackoffMs,
            rand
          )
        : computePollDelayWithJitter(this.basePollMs, Math.min(3_000, Math.floor(this.basePollMs * 0.15)), rand);

    this.timerHandle =
      this.env.setTimer?.(() => {
        this.timerHandle = null;
        void this.refreshNow({ force: true, broadcastDelta: true });
      }, delayMs) ?? null;
  }

  private getCombinedTrackedIds(): string[] {
    const merged = new Set<string>();
    for (const item of this.snapshot.items) {
      merged.add(item.id);
    }
    for (const group of this.trackedIdGroups.values()) {
      for (const id of group) {
        if (merged.size >= 100) break;
        merged.add(id);
      }
    }
    return Array.from(merged).slice(0, 100);
  }

  start() {
    if (this.started) return;
    this.started = true;

    const unsubVis = this.env.onVisibilityChange?.(() => {
      if (this.env.isDocumentVisible()) {
        void this.refreshNow({ force: false, broadcastDelta: false });
      } else {
        this.clearScheduledPoll();
        this.setState({ connectionState: 'paused' });
      }
    });
    if (unsubVis) this.cleanups.push(unsubVis);

    const unsubFocus = this.env.onWindowFocus?.(() => {
      if (this.env.isDocumentVisible()) {
        void this.refreshNow({ force: false, broadcastDelta: false });
      }
    });
    if (unsubFocus) this.cleanups.push(unsubFocus);

    const unsubOnline = this.env.onOnlineChange?.((online) => {
      if (online) {
        void this.refreshNow({ force: false, broadcastDelta: false });
      } else {
        this.clearScheduledPoll();
        this.setState({ connectionState: 'offline' });
      }
    });
    if (unsubOnline) this.cleanups.push(unsubOnline);

    try {
      const channel = this.env.createBroadcastChannel?.(
        NOTIFICATION_BROADCAST_CHANNEL_NAME
      );
      if (channel) {
        channel.onmessage = (event: MessageEvent) => {
          this.handleBroadcastMessage(event?.data);
        };
        this.broadcastChannel = channel;
      }
    } catch {
      this.broadcastChannel = null;
    }

    if (!this.env.isNavigatorOnline()) {
      this.setState({ connectionState: 'offline' });
      return;
    }

    if (!this.env.isDocumentVisible()) {
      this.setState({ connectionState: 'paused' });
      return;
    }

    this.scheduleNextPoll();
  }

  stop() {
    if (!this.started) return;
    this.started = false;
    this.clearScheduledPoll();
    for (const cleanup of this.cleanups) {
      cleanup();
    }
    this.cleanups = [];
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.onmessage = null;
        this.broadcastChannel.close();
      } catch {
        // ignore close failures
      }
      this.broadcastChannel = null;
    }
  }

  async refreshNow(options?: {
    force?: boolean;
    broadcastDelta?: boolean;
  }): Promise<NotificationDeltaSyncResult | null> {
    if (!this.env.isNavigatorOnline()) {
      this.clearScheduledPoll();
      this.setState({ connectionState: 'offline' });
      return null;
    }

    const nowMs = this.env.now?.() ?? Date.now();
    if (
      !options?.force &&
      this.lastSyncCompletedAtMs > 0 &&
      nowMs - this.lastSyncCompletedAtMs < this.coalesceMs
    ) {
      this.scheduleNextPoll();
      return this.snapshot.lastDelta;
    }

    if (this.inflightSync) {
      if (options?.force) {
        this.pendingForcedRefresh = true;
      }
      return this.inflightSync;
    }

    this.clearScheduledPoll();
    this.setState({ connectionState: 'syncing' });

    const runSync = async (): Promise<NotificationDeltaSyncResult | null> => {
      try {
        const res = await this.env.fetchDelta({
          sinceCursor: this.snapshot.latestCursor ?? undefined,
          trackedIds: this.getCombinedTrackedIds(),
          limit: 20,
        });

        if (!res.ok) {
          const failures = this.snapshot.consecutiveFailures + 1;
          this.setState({
            connectionState: 'reconnecting',
            lastError: res.error || 'Unable to synchronize notifications.',
            consecutiveFailures: failures,
          });
          return null;
        }

        const delta = res.data;
        const merged = applyDeltaToNotificationList({
          currentItems: this.snapshot.items,
          newItems: delta.newItems,
          stateUpdates: delta.stateUpdates,
          filters: { status: 'ALL', sort: 'newest' },
          prependNewItems: true,
          maxItems: 40,
        });

        this.lastSyncCompletedAtMs = this.env.now?.() ?? Date.now();
        this.setState({
          items: merged.changed ? merged.items : this.snapshot.items,
          unreadCount: delta.unreadCount,
          byCategory: delta.byCategory,
          latestCursor: delta.latestCursor ?? this.snapshot.latestCursor,
          connectionState: 'idle',
          lastSyncedAt: delta.syncedAt,
          lastError: null,
          lastDelta: delta,
          consecutiveFailures: 0,
        });

        if (options?.broadcastDelta && delta.newItems.length > 0) {
          this.publishBroadcast({
            operation: 'DELTA',
            notificationIds: delta.newItems.map((i) => i.id),
            unreadCount: delta.unreadCount,
          });
        }

        return delta;
      } catch (err) {
        const failures = this.snapshot.consecutiveFailures + 1;
        this.setState({
          connectionState: 'reconnecting',
          lastError:
            err instanceof Error
              ? err.message
              : 'Notification sync connection interrupted.',
          consecutiveFailures: failures,
        });
        return null;
      } finally {
        this.inflightSync = null;
        if (this.pendingForcedRefresh && this.started) {
          this.pendingForcedRefresh = false;
          void this.refreshNow({ force: true, broadcastDelta: false });
        } else {
          this.scheduleNextPoll();
        }
      }
    };

    this.inflightSync = runSync();
    return this.inflightSync;
  }

  publishBroadcast(params: {
    operation: NotificationBroadcastOperation;
    notificationIds?: string[];
    unreadCount: number;
  }) {
    if (!this.broadcastChannel) return;
    const msg = buildSanitizedBroadcastMessage({
      tabId: this.tabId,
      operation: params.operation,
      notificationIds: params.notificationIds,
      unreadCount: params.unreadCount,
    });
    try {
      this.broadcastChannel.postMessage(msg);
    } catch {
      // Ignore postMessage failure on closed or unsupported channels
    }
  }

  handleBroadcastMessage(raw: unknown) {
    const parsed = parseSanitizedBroadcastMessage(raw);
    if (!parsed || parsed.tabId === this.tabId) return;

    const idSet = new Set(parsed.notificationIds ?? []);
    const updatedItems = this.snapshot.items
      .map((item) => {
        if (parsed.operation === 'MARK_ALL_READ') {
          return { ...item, read: true };
        }
        if (parsed.operation === 'MARK_READ' && idSet.has(item.id)) {
          return { ...item, read: true };
        }
        if (parsed.operation === 'MARK_UNREAD' && idSet.has(item.id)) {
          return { ...item, read: false, readAt: null };
        }
        return item;
      })
      .filter((item) => {
      if (
        parsed.operation === 'ARCHIVE' &&
        idSet.has(item.id)
      ) {
        return false;
      }
      if (parsed.operation === 'ARCHIVE_ALL_READ' && item.read) {
        return false;
      }
      if (parsed.operation === 'DELETE' && idSet.has(item.id)) {
        return false;
      }
      if (parsed.operation === 'DELETE_READ' && item.read) {
        return false;
      }
      return true;
      });

    this.setState({
      items: updatedItems,
      unreadCount: parsed.unreadCount,
      lastBroadcast: parsed,
    });

    // Authoritative server verification in background whenever remote tab changes state
    if (this.started && this.env.isDocumentVisible() && this.env.isNavigatorOnline()) {
      void this.refreshNow({ force: true, broadcastDelta: false });
    }
  }

  applyLocalMutation(params: {
    operation: NotificationBroadcastOperation;
    notificationIds?: string[];
    unreadCount: number;
  }) {
    const idSet = new Set(params.notificationIds ?? []);
    const nextItems = this.snapshot.items
      .map((item) => {
        if (params.operation === 'MARK_ALL_READ') {
          return { ...item, read: true };
        }
        if (params.operation === 'MARK_READ' && idSet.has(item.id)) {
          return { ...item, read: true };
        }
        if (params.operation === 'MARK_UNREAD' && idSet.has(item.id)) {
          return { ...item, read: false, readAt: null };
        }
        return item;
      })
      .filter((item) => {
        if (params.operation === 'ARCHIVE' && idSet.has(item.id)) {
          return false;
        }
        if (params.operation === 'ARCHIVE_ALL_READ' && item.read) {
          return false;
        }
        if (params.operation === 'DELETE' && idSet.has(item.id)) {
          return false;
        }
        if (params.operation === 'DELETE_READ' && item.read) {
          return false;
        }
        return true;
      });

    this.setState({
      items: nextItems,
      unreadCount: Math.max(0, params.unreadCount),
    });

    this.publishBroadcast(params);
  }
}

let sharedBrowserEngine: NotificationRealtimeEngine | null = null;

export function getSharedNotificationRealtimeEngine(): NotificationRealtimeEngine {
  if (!sharedBrowserEngine) {
    sharedBrowserEngine = new NotificationRealtimeEngine();
  }
  return sharedBrowserEngine;
}
