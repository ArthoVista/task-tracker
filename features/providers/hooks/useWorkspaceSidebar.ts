'use client';

import { useCallback, useEffect, useState } from 'react';
import type { WorkspaceSidebarSlice } from '../types/workspace-context.types';

const SIDEBAR_PREF_KEY = 'arthovista_sidebar_collapsed';

export function useWorkspaceSidebar(): WorkspaceSidebarSlice {
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        if (window.localStorage.getItem(SIDEBAR_PREF_KEY) === 'true') {
          setSidebarCollapsedState(true);
        }
      } catch {
        // ignore storage restrictions
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const setSidebarCollapsed = useCallback((collapsed: boolean) => {
    setSidebarCollapsedState(collapsed);
    try {
      window.localStorage.setItem(SIDEBAR_PREF_KEY, String(collapsed));
    } catch {
      // ignore
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsedState((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_PREF_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  return { sidebarCollapsed, setSidebarCollapsed, toggleSidebar };
}
