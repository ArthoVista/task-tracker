'use client';

import { useCallback, useState } from 'react';
import { isAdminMember } from '@/lib/auth-client';
import {
  addProjectMemberAction,
  createProjectAction,
  deleteProjectAction,
  removeProjectMemberAction,
  updateProjectAction,
} from '@/features/projects/actions';
import type {
  DepartmentItem,
  DepartmentName,
  Project,
  Task,
  TeamMember,
} from '@/types';
import type {
  CreateProjectInput,
  ToastMessage,
} from '../types/workspace-context.types';
import { useSyncedRef } from './useSyncedRef';

export function useWorkspaceProjects(params: {
  initialProjects: Project[];
  departmentsRef: React.RefObject<DepartmentItem[]>;
  teamMembersRef: React.RefObject<TeamMember[]>;
  currentMemberRef: React.RefObject<TeamMember | null>;
  tasksRef: React.RefObject<Task[]>;
  setTasks: React.Dispatch<React.SetStateAction<Task[]>>;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
}) {
  const {
    initialProjects,
    departmentsRef,
    teamMembersRef,
    currentMemberRef,
    tasksRef,
    setTasks,
    pushToast,
  } = params;

  const [projects, setProjects] = useState<Project[]>(initialProjects);
  const projectsRef = useSyncedRef(projects);

  const createProject = useCallback(
    async (input: CreateProjectInput): Promise<Project | null> => {
      const tempId = `temp-proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const dept = departmentsRef.current.find((d) => d.id === input.departmentId);
      const ownerId = input.ownerId || currentMemberRef.current?.id || '';
      const ownerMember = teamMembersRef.current.find((m) => m.id === ownerId);
      const nonAdminMemberIds = (input.memberIds ?? []).filter(
        (id) => !isAdminMember(teamMembersRef.current.find((m) => m.id === id))
      );
      const memberIds = Array.from(
        new Set(
          isAdminMember(ownerMember)
            ? nonAdminMemberIds
            : [ownerId, ...nonAdminMemberIds]
        )
      );
      const derivedCode =
        input.code.trim().toUpperCase() ||
        input.name
          .trim()
          .split(/\s+/)
          .map((w) => w[0] ?? '')
          .join('')
          .slice(0, 4)
          .toUpperCase();

      const optimisticProject: Project = {
        id: tempId,
        code: derivedCode,
        name: input.name.trim(),
        description: input.description.trim(),
        ownerId,
        memberIds,
        startDate: input.startDate,
        deadline: input.deadline,
        status: input.status,
        department: (dept?.name ??
          input.department ??
          currentMemberRef.current?.department ??
          'IT') as DepartmentName,
        departmentId: dept?.id ?? input.departmentId ?? '',
      };

      setProjects((prev) => [optimisticProject, ...prev]);
      pushToast({
        title: `Project "${optimisticProject.name}" created`,
        variant: 'success',
      });

      void createProjectAction(input).then((res) => {
        if (!res.ok) {
          setProjects((prev) => prev.filter((p) => p.id !== tempId));
          pushToast({
            title: 'Create project denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === tempId ? res.data : p))
        );
        setTasks((prev) =>
          prev.map((t) =>
            t.projectId === tempId ? { ...t, projectId: res.data.id } : t
          )
        );
      });

      return optimisticProject;
    },
    [departmentsRef, teamMembersRef, currentMemberRef, setTasks, pushToast]
  );

  const updateProject = useCallback(
    async (projectId: string, updates: Partial<Project>): Promise<boolean> => {
      const previous = projectsRef.current.find((p) => p.id === projectId);
      const nextDept = updates.departmentId
        ? departmentsRef.current.find((d) => d.id === updates.departmentId)
        : undefined;
      const normalizedUpdates: Partial<Project> = {
        ...updates,
        ...(nextDept ? { department: nextDept.name } : {}),
      };
      if (previous) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId ? { ...p, ...normalizedUpdates } : p
          )
        );
      }
      pushToast({ title: 'Project updated', variant: 'success' });
      if (projectId.startsWith('temp-')) return true;

      void updateProjectAction(projectId, updates).then((res) => {
        if (!res.ok) {
          if (previous) {
            setProjects((prev) =>
              prev.map((p) => (p.id === projectId ? previous : p))
            );
          }
          pushToast({
            title: 'Project update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? res.data : p))
        );
      });
      return true;
    },
    [projectsRef, departmentsRef, pushToast]
  );

  const deleteProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      const previousProject = projectsRef.current.find((p) => p.id === projectId);
      const previousTasks = tasksRef.current.filter(
        (t) => t.projectId === projectId
      );
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      setTasks((prev) => prev.filter((t) => t.projectId !== projectId));
      pushToast({ title: 'Project deleted', variant: 'warning' });
      if (projectId.startsWith('temp-')) return true;

      void deleteProjectAction(projectId).then((res) => {
        if (!res.ok) {
          if (previousProject) {
            setProjects((prev) => [previousProject, ...prev]);
          }
          if (previousTasks.length > 0) {
            setTasks((prev) => [...previousTasks, ...prev]);
          }
          pushToast({
            title: 'Delete project denied',
            description: res.error,
            variant: 'danger',
          });
        }
      });
      return true;
    },
    [projectsRef, tasksRef, setTasks, pushToast]
  );

  const addProjectMember = useCallback(
    async (projectId: string, userId: string): Promise<boolean> => {
      const previous = projectsRef.current.find((p) => p.id === projectId);
      if (previous && !previous.memberIds.includes(userId)) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, memberIds: [...p.memberIds, userId] }
              : p
          )
        );
      }
      pushToast({ title: 'Member added to project', variant: 'success' });
      if (projectId.startsWith('temp-')) return true;

      void addProjectMemberAction(projectId, userId).then((res) => {
        if (!res.ok) {
          if (previous) {
            setProjects((prev) =>
              prev.map((p) => (p.id === projectId ? previous : p))
            );
          }
          pushToast({
            title: 'Member update denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? res.data : p))
        );
      });
      return true;
    },
    [projectsRef, pushToast]
  );

  const removeProjectMember = useCallback(
    async (projectId: string, userId: string): Promise<boolean> => {
      const previous = projectsRef.current.find((p) => p.id === projectId);
      if (previous) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, memberIds: p.memberIds.filter((id) => id !== userId) }
              : p
          )
        );
      }
      pushToast({ title: 'Member removed from project', variant: 'default' });
      if (projectId.startsWith('temp-')) return true;

      void removeProjectMemberAction(projectId, userId).then((res) => {
        if (!res.ok) {
          if (previous) {
            setProjects((prev) =>
              prev.map((p) => (p.id === projectId ? previous : p))
            );
          }
          pushToast({
            title: 'Member removal denied',
            description: res.error,
            variant: 'danger',
          });
          return;
        }
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? res.data : p))
        );
      });
      return true;
    },
    [projectsRef, pushToast]
  );

  return {
    projects,
    setProjects,
    projectsRef,
    createProject,
    updateProject,
    deleteProject,
    addProjectMember,
    removeProjectMember,
  };
}
