import { recordPerfMetric } from '@/lib/perf';
import type { AuthUser } from '@/lib/rbac';
import type { WorkspaceBundle } from '@/types';
import {
  assembleHrReferenceBundle,
  assembleWorkspaceBundle,
  filterVisibleNotes,
} from './workspace-loader/bundle-transform';
import {
  loadWorkspaceBundleSingleQuery,
  loadWorkspaceCatalogAndMeta,
  loadWorkspaceUserFeeds,
  loadWorkspaceUsersSingleQuery,
} from './workspace-loader/queries';

export {
  assembleHrReferenceBundle,
  assembleWorkspaceBundle,
  filterVisibleNotes,
  loadWorkspaceBundleSingleQuery,
  loadWorkspaceCatalogAndMeta,
  loadWorkspaceUserFeeds,
};

export async function loadWorkspaceBundleForUser(
  user: AuthUser
): Promise<WorkspaceBundle> {
  const start = performance.now();
  let queryDurationMs = 0;
  let serializationDurationMs = 0;
  try {
    const qStart = performance.now();
    const { meta, entities, feeds } = await loadWorkspaceBundleSingleQuery(user);
    queryDurationMs = performance.now() - qStart;

    const serStart = performance.now();
    const bundle = assembleWorkspaceBundle({ user, meta, entities, feeds });
    serializationDurationMs = performance.now() - serStart;

    recordPerfMetric('workspace:loadBundle', performance.now() - start, {
      category: 'dashboard',
      ok: true,
      breakdown: {
        queryCount: 1,
        queryDurationMs,
        serializationDurationMs,
      },
    });
    return bundle;
  } catch (err) {
    recordPerfMetric('workspace:loadBundle', performance.now() - start, {
      category: 'dashboard',
      ok: false,
      breakdown: {
        queryCount: 1,
        queryDurationMs,
        serializationDurationMs,
      },
    });
    throw err;
  }
}

/**
 * Lightweight SSR reference bundle for HR & Admin access routes:
 * consolidates metadata, users, and user feeds in parallel (3 queries total).
 */
export async function loadHrWorkspaceReferenceBundle(
  user: AuthUser
): Promise<WorkspaceBundle> {
  const start = performance.now();
  let queryDurationMs = 0;
  let serializationDurationMs = 0;
  try {
    const qStart = performance.now();
    const [allUsers, meta, feeds] = await Promise.all([
      loadWorkspaceUsersSingleQuery(user.workspaceId),
      loadWorkspaceCatalogAndMeta(user.workspaceId, user.id, user.isAdmin),
      loadWorkspaceUserFeeds(user.workspaceId, user.id, user.isAdmin),
    ]);
    queryDurationMs = performance.now() - qStart;

    const serStart = performance.now();
    const bundle = assembleHrReferenceBundle({ user, allUsers, meta, feeds });
    serializationDurationMs = performance.now() - serStart;

    recordPerfMetric('workspace:loadHrReferenceBundle', performance.now() - start, {
      category: 'dashboard',
      ok: true,
      breakdown: {
        queryCount: 3,
        queryDurationMs,
        serializationDurationMs,
      },
    });
    return bundle;
  } catch (err) {
    recordPerfMetric('workspace:loadHrReferenceBundle', performance.now() - start, {
      category: 'dashboard',
      ok: false,
      breakdown: {
        queryCount: 3,
        queryDurationMs,
        serializationDurationMs,
      },
    });
    throw err;
  }
}
