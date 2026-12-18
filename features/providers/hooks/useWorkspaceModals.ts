'use client';

import { useCallback, useState } from 'react';
import type { Task } from '@/types';
import type { WorkspaceTaskModalsSlice } from '../types/workspace-context.types';

export function useWorkspaceModals(
  ensureTaskDetailsLoaded: (taskId: string) => Promise<void>
): WorkspaceTaskModalsSlice & {
  resetModals: () => void;
  replaceSelectedTaskId: (tempId: string, nextId: string) => void;
} {
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [createTaskModalOpen, setCreateTaskModalOpen] = useState(false);
  const [createTaskDefaultProjectId, setCreateTaskDefaultProjectId] = useState<
    string | undefined
  >(undefined);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [createProjectModalOpen, setCreateProjectModalOpen] = useState(false);

  const openTaskDrawer = useCallback(
    (taskId: string | null) => {
      setSelectedTaskId(taskId);
      if (taskId) {
        void ensureTaskDetailsLoaded(taskId);
      }
    },
    [ensureTaskDetailsLoaded]
  );

  const openCreateTaskModal = useCallback((defaultProjectId?: string) => {
    setEditingTask(null);
    setCreateTaskDefaultProjectId(defaultProjectId);
    setCreateTaskModalOpen(true);
  }, []);

  const openEditTaskModal = useCallback(
    (task: Task | null) => {
      setEditingTask(task);
      setCreateTaskDefaultProjectId(task?.projectId);
      setCreateTaskModalOpen(Boolean(task));
      if (task && task.detailsLoaded === false) {
        void ensureTaskDetailsLoaded(task.id);
      }
    },
    [ensureTaskDetailsLoaded]
  );

  const closeCreateTaskModal = useCallback(() => {
    setCreateTaskModalOpen(false);
    setEditingTask(null);
    setCreateTaskDefaultProjectId(undefined);
  }, []);

  const openCreateProjectModal = useCallback(
    () => setCreateProjectModalOpen(true),
    []
  );
  const closeCreateProjectModal = useCallback(
    () => setCreateProjectModalOpen(false),
    []
  );

  const resetModals = useCallback(() => {
    setSelectedTaskId(null);
    setCreateTaskModalOpen(false);
    setCreateProjectModalOpen(false);
    setEditingTask(null);
  }, []);

  const replaceSelectedTaskId = useCallback(
    (tempId: string, nextId: string) => {
      setSelectedTaskId((cur) => (cur === tempId ? nextId : cur));
    },
    []
  );

  return {
    selectedTaskId,
    openTaskDrawer,
    createTaskModalOpen,
    createTaskDefaultProjectId,
    openCreateTaskModal,
    closeCreateTaskModal,
    editingTask,
    openEditTaskModal,
    createProjectModalOpen,
    openCreateProjectModal,
    closeCreateProjectModal,
    resetModals,
    replaceSelectedTaskId,
  };
}
