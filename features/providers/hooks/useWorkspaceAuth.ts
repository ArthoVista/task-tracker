'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { logoutAction } from '@/features/auth/actions/auth.actions';
import type { LoginActionData } from '@/features/auth/types/auth.types';
import { getWorkspaceDataAction } from '@/features/providers/actions/workspace.actions';
import type {
  ActionResult,
  LoginRole,
  TeamMember,
  WorkspaceBundle,
  WorkspaceOption,
} from '@/types';
import type { ToastMessage } from '../types/workspace-context.types';

export function useWorkspaceAuth(params: {
  initialBundle: WorkspaceBundle | null;
  skipAutoFetch: boolean;
  onApplyBundle: (bundle: WorkspaceBundle) => void;
  onClearState: () => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
}) {
  const {
    initialBundle,
    skipAutoFetch,
    onApplyBundle,
    onClearState,
    pushToast,
  } = params;

  const [authReady, setAuthReady] = useState(
    () => Boolean(initialBundle) || skipAutoFetch
  );
  const [isAuthenticated, setIsAuthenticated] = useState(() =>
    Boolean(initialBundle)
  );
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(
    () => initialBundle?.workspace.id ?? 'arthovista-hq'
  );
  const [currentMember, setCurrentMember] = useState<TeamMember | null>(
    () => initialBundle?.currentUser ?? null
  );
  const [hasFinanceAccess, setHasFinanceAccess] = useState(() =>
    initialBundle
      ? (initialBundle.hasFinanceAccess ??
        Boolean(initialBundle.currentUser.isAdminRole))
      : false
  );
  const [workspaceMeta, setWorkspaceMeta] = useState<WorkspaceOption>(
    () =>
      initialBundle?.workspace ?? {
        id: 'arthovista-hq',
        name: 'ArthoVista Workspace',
        plan: 'Enterprise',
        memberCount: 0,
      }
  );

  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  const clearAuth = useCallback(() => {
    setIsAuthenticated(false);
    setCurrentMember(null);
    setHasFinanceAccess(false);
    onClearState();
  }, [onClearState]);

  const applyAuthBundle = useCallback(
    (bundle: WorkspaceBundle) => {
      setCurrentMember(bundle.currentUser);
      setHasFinanceAccess(
        bundle.hasFinanceAccess ?? Boolean(bundle.currentUser.isAdminRole)
      );
      setWorkspaceMeta(bundle.workspace);
      setActiveWorkspaceId(bundle.workspace.id);
      onApplyBundle(bundle);
      setIsAuthenticated(true);
      setAuthReady(true);
    },
    [onApplyBundle]
  );

  const refreshWorkspace = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const promise = (async () => {
      try {
        const res = await getWorkspaceDataAction();
        if (!res.ok) {
          clearAuth();
          setAuthReady(true);
          return;
        }
        applyAuthBundle(res.data);
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = promise;
    return promise;
  }, [applyAuthBundle, clearAuth]);

  useEffect(() => {
    let active = true;
    if (
      skipAutoFetch ||
      initialBundle !== null ||
      (typeof window !== 'undefined' && window.location.pathname === '/login')
    ) {
      queueMicrotask(() => {
        if (active) setAuthReady(true);
      });
      return () => {
        active = false;
      };
    }

    getWorkspaceDataAction()
      .then((res) => {
        if (!active) return;
        if (!res.ok) {
          clearAuth();
          setAuthReady(true);
          return;
        }
        applyAuthBundle(res.data);
      })
      .catch(() => {
        if (!active) return;
        clearAuth();
        setAuthReady(true);
      });

    return () => {
      active = false;
    };
  }, [applyAuthBundle, clearAuth, initialBundle, skipAutoFetch]);

  const loginWithCredentials = useCallback(
    async (
      email: string,
      password: string,
      preferredRole?: LoginRole
    ): Promise<{ ok: boolean; error?: string }> => {
      let res: ActionResult<LoginActionData>;
      try {
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, role: preferredRole }),
          cache: 'no-store',
        });
        res = (await response.json()) as ActionResult<LoginActionData>;
      } catch {
        return { ok: false, error: 'Network error while signing in.' };
      }
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      if (res.data.workspace) {
        applyAuthBundle(res.data.workspace);
      } else {
        setCurrentMember(res.data.user);
        setIsAuthenticated(true);
        setAuthReady(true);
      }
      pushToast({
        title: `Signed in as ${res.data.user.name}`,
        description: `${res.data.user.loginRole} · ${res.data.user.systemRole}`,
        variant: 'success',
      });
      return { ok: true };
    },
    [applyAuthBundle, pushToast]
  );

  const logout = useCallback(async () => {
    await logoutAction();
    clearAuth();
    pushToast({
      title: 'Signed out of ArthoVista Workspace',
      variant: 'default',
    });
  }, [clearAuth, pushToast]);

  return {
    authReady,
    isAuthenticated,
    activeWorkspaceId,
    setActiveWorkspaceId,
    currentMember,
    setCurrentMember,
    hasFinanceAccess,
    workspaceMeta,
    refreshWorkspace,
    loginWithCredentials,
    logout,
  };
}
