'use client';

import { useCallback, useRef, useState } from 'react';
import { getProjectByIdAction } from '@/features/projects/actions';
import {
  addTaskCommentAction,
  addTaskCommentReplyAction,
  createTaskAction,
  deleteTaskAction,
  getTaskByIdAction,
  updateTaskAction,
  updateTaskStatusAction,
} from '@/features/tasks/actions';
import type { Project, Task, TaskStatus, TeamMember } from '@/types';
import type {
  CreateTaskInput,
  ToastMessage,
} from '../types/workspace-context.types';
import {
  buildOptimisticTask,
  mergeUpdatedTaskPayload,
  upsertTasksList,
} from '../utils/task-merge';
import { useSyncedRef } from './useSyncedRef';

export function useWorkspaceTasks(params: {
  initialTasks: Task[];
  projectsRef: React.RefObject<Project[]>;
  currentMemberRef: React.RefObject<TeamMember | null>;
  setProjects: React.Dispatch<React.SetStateAction<Project[]>>;
  onTaskIdReplaced?: (tempId: string, nextId: string) => void;
  onTaskDeleted?: (taskId: string) => void;
  onTaskHydrated?: (task: Task) => void;
  onTasksUpserted?: (byId: Map<string, Task>) => void;
  refreshWorkspace: () => Promise<void>;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
}) {
  const {
    initialTasks,
    projectsRef,
    currentMemberRef,
    setProjects,
    onTaskIdReplaced,
    onTaskDeleted,
    onTaskHydrated,
    onTasksUpserted,
    refreshWorkspace,
    pushToast,
  } = params;

  const [tasks, setTasks] = useState<Task[]>(initialTasks);
  const tasksRef = useSyncedRef(tasks);
  const taskDetailsInFlightRef = useRef<Map<string, Promise<void>>>(new Map());

  const createTask = useCallback(
    async (input: CreateTaskInput): Promise<Task | null> => {
      const proj = projectsRef.current.find((p) => p.id === input.projectId);
      const existingCount = tasksRef.current.filter(
        (t) => t.projectId === input.projectId
      ).length;
      const optimisticTask = buildOptimisticTask({
        input,
        project: proj,
        currentMember: currentMemberRef.current,
        existingProjectTaskCount: existingCount,
      });
      const tempId = optimisticTask.id;

      setTasks((prev) => [optimisticTask, ...prev]);
      pushToast({
        title: `Task ${optimisticTask.code} created`,
        description: optimisticTask.title,
        variant: 'success',
      });

      void createTaskAction(input).then((res) => {
        if (!res.ok) {
          setTasks((prev) => prev.filter((t) => t.id !== tempId));
          onTaskDeleted?.(tempId);
          pushToast({
            title: 'Action blocked',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) => prev.map((t) => (t.id === tempId ? res.data : t)));
        onTaskIdReplaced?.(tempId, res.data.id);
        if (!proj && res.data.projectId) {
          void getProjectByIdAction(res.data.projectId).then((projRes) => {
            if (projRes.ok) {
              setProjects((prev) =>
                prev.some((p) => p.id === projRes.data.id)
                  ? prev
                  : [projRes.data, ...prev]
              );
            } else {
              void refreshWorkspace();
            }
          });
        }
      });

      return optimisticTask;
    },
    [
      projectsRef,
      tasksRef,
      currentMemberRef,
      setProjects,
      onTaskDeleted,
      onTaskIdReplaced,
      refreshWorkspace,
      pushToast,
    ]
  );

  const updateTask = useCallback(
    async (taskId: string, updates: Partial<Task>): Promise<boolean> => {
      const previous = tasksRef.current.find((t) => t.id === taskId);
      if (previous) {
        setTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t))
        );
      }
      if (taskId.startsWith('temp-')) return true;

      void updateTaskAction(taskId, updates).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? mergeUpdatedTaskPayload(t, res.data) : t
          )
        );
      });
      return true;
    },
    [tasksRef, pushToast]
  );

  const updateTaskStatus = useCallback(
    async (taskId: string, status: TaskStatus): Promise<boolean> => {
      const previous = tasksRef.current.find((t) => t.id === taskId);
      if (previous) {
        setTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, status } : t))
        );
      }
      if (taskId.startsWith('temp-')) return true;

      pushToast({ title: `Status updated to ${status}`, variant: 'success' });

      void updateTaskStatusAction(taskId, status).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Status update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? mergeUpdatedTaskPayload(t, res.data) : t
          )
        );
      });
      return true;
    },
    [tasksRef, pushToast]
  );

  const deleteTask = useCallback(
    async (taskId: string): Promise<boolean> => {
      const target = tasksRef.current.find((t) => t.id === taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      onTaskDeleted?.(taskId);
      if (target) {
        pushToast({
          title: `Deleted ${target.code}`,
          description: target.title,
          variant: 'warning',
        });
      }
      if (taskId.startsWith('temp-')) return true;

      void deleteTaskAction(taskId).then((res) => {
        if (!res.ok && target) {
          setTasks((prev) => [target, ...prev]);
          pushToast({
            title: 'Delete denied',
            description: res.error,
            variant: 'danger',
          });
        }
      });
      return true;
    },
    [tasksRef, onTaskDeleted, pushToast]
  );

  const addTaskComment = useCallback(
    async (
      taskId: string,
      content: string,
      kind?: 'comment' | 'admin_note',
      targetUserId?: string
    ): Promise<boolean> => {
      const trimmed = content.trim();
      if (!trimmed) return false;

      const previous = tasksRef.current.find((t) => t.id === taskId);
      const actor = currentMemberRef.current;
      const tempComment = {
        id: `temp-cmt-${Date.now()}`,
        authorId: actor?.id ?? '',
        authorName: actor?.name,
        authorRole: actor?.loginRole,
        content: trimmed,
        kind: kind ?? 'comment',
        targetUserId,
        createdAt: new Date().toISOString(),
        replies: [],
      };
      if (previous) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? { ...t, comments: [...t.comments, tempComment] }
              : t
          )
        );
      }
      pushToast({ title: 'Comment posted', variant: 'success' });
      if (taskId.startsWith('temp-')) return true;

      void addTaskCommentAction({
        taskId,
        content: trimmed,
        kind,
        targetUserId,
      }).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Comment blocked',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) => prev.map((t) => (t.id === taskId ? res.data : t)));
      });
      return true;
    },
    [tasksRef, currentMemberRef, pushToast]
  );

  const addTaskCommentReply = useCallback(
    async (
      taskId: string,
      commentId: string,
      content: string
    ): Promise<boolean> => {
      const trimmed = content.trim();
      if (!trimmed) return false;

      const previous = tasksRef.current.find((t) => t.id === taskId);
      const actor = currentMemberRef.current;
      const tempReply = {
        id: `temp-rpl-${Date.now()}`,
        authorId: actor?.id ?? '',
        authorName: actor?.name,
        authorRole: actor?.loginRole ?? 'IT',
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      if (previous) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  comments: t.comments.map((c) =>
                    c.id === commentId
                      ? { ...c, replies: [...(c.replies ?? []), tempReply] }
                      : c
                  ),
                }
              : t
          )
        );
      }
      pushToast({ title: 'Reply posted', variant: 'success' });
      if (taskId.startsWith('temp-') || commentId.startsWith('temp-')) {
        return true;
      }

      void addTaskCommentReplyAction({
        taskId,
        commentId,
        content: trimmed,
      }).then((res) => {
        if (!res.ok) {
          if (previous) {
            setTasks((prev) =>
              prev.map((t) => (t.id === taskId ? previous : t))
            );
          }
          pushToast({
            title: 'Reply blocked',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setTasks((prev) => prev.map((t) => (t.id === taskId ? res.data : t)));
      });
      return true;
    },
    [tasksRef, currentMemberRef, pushToast]
  );

  const ensureTaskDetailsLoaded = useCallback(
    async (taskId: string) => {
      const existing = tasksRef.current.find((t) => t.id === taskId);
      if (!existing || existing.detailsLoaded !== false) {
        return;
      }
      const inFlight = taskDetailsInFlightRef.current.get(taskId);
      if (inFlight) return inFlight;

      const promise = (async () => {
        try {
          const res = await getTaskByIdAction(taskId);
          if (!res.ok) return;
          const hydrated = { ...res.data, detailsLoaded: true };
          setTasks((prev) =>
            prev.map((t) => (t.id === taskId ? hydrated : t))
          );
          onTaskHydrated?.(hydrated);
        } finally {
          taskDetailsInFlightRef.current.delete(taskId);
        }
      })();

      taskDetailsInFlightRef.current.set(taskId, promise);
      return promise;
    },
    [tasksRef, onTaskHydrated]
  );

  const upsertTasksInState = useCallback(
    (items: Task[]) => {
      if (items.length === 0) return;
      const byId = new Map(items.map((item) => [item.id, item]));
      setTasks((prev) => upsertTasksList(prev, items));
      onTasksUpserted?.(byId);
    },
    [onTasksUpserted]
  );

  return {
    tasks,
    setTasks,
    tasksRef,
    createTask,
    updateTask,
    updateTaskStatus,
    deleteTask,
    addTaskComment,
    addTaskCommentReply,
    ensureTaskDetailsLoaded,
    upsertTasksInState,
  };
}
