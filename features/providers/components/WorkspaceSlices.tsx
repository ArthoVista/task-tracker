'use client';

import React, { createContext, useContext } from 'react';
import type {
  WorkspaceNotificationsSlice,
  WorkspaceSidebarSlice,
  WorkspaceTaskModalsSlice,
} from '../types/workspace-context.types';

export const SidebarUiContext = createContext<WorkspaceSidebarSlice | null>(null);
export const NotificationFeedContext =
  createContext<WorkspaceNotificationsSlice | null>(null);
export const TaskOverlayContext =
  createContext<WorkspaceTaskModalsSlice | null>(null);

export function WorkspaceSliceProviders({
  sidebar,
  notifications,
  taskModals,
  children,
}: {
  sidebar: WorkspaceSidebarSlice;
  notifications: WorkspaceNotificationsSlice;
  taskModals: WorkspaceTaskModalsSlice;
  children: React.ReactNode;
}) {
  return (
    <SidebarUiContext.Provider value={sidebar}>
      <NotificationFeedContext.Provider value={notifications}>
        <TaskOverlayContext.Provider value={taskModals}>
          {children}
        </TaskOverlayContext.Provider>
      </NotificationFeedContext.Provider>
    </SidebarUiContext.Provider>
  );
}

export function useWorkspaceSidebarContext(): WorkspaceSidebarSlice {
  const ctx = useContext(SidebarUiContext);
  if (!ctx) {
    throw new Error(
      'useWorkspaceSidebarContext must be used inside WorkspaceProvider'
    );
  }
  return ctx;
}

export function useWorkspaceNotificationsContext(): WorkspaceNotificationsSlice {
  const ctx = useContext(NotificationFeedContext);
  if (!ctx) {
    throw new Error(
      'useWorkspaceNotificationsContext must be used inside WorkspaceProvider'
    );
  }
  return ctx;
}

export function useWorkspaceTaskModalsContext(): WorkspaceTaskModalsSlice {
  const ctx = useContext(TaskOverlayContext);
  if (!ctx) {
    throw new Error(
      'useWorkspaceTaskModalsContext must be used inside WorkspaceProvider'
    );
  }
  return ctx;
}
