'use client';

import { useCallback } from 'react';
import {
  updateMyProfileAction,
  updateWorkspaceSettingsAction,
} from '@/features/providers/actions/workspace.actions';
import {
  createRoleAction,
  deleteRoleAction,
  updateRolePermissionsAction,
} from '@/features/roles/actions/roles.actions';
import {
  createEmployeeAccountAction,
  deleteTeamMemberAction,
  resetEmployeePasswordAction,
  updateTeamMemberAction,
} from '@/features/team/actions/team.actions';
import type {
  PermissionKey,
  RoleDefinition,
  TeamMember,
  WorkspaceSettings,
} from '@/types';
import type {
  CreateUserInput,
  ToastMessage,
  UpdateUserInput,
} from '../types/workspace-context.types';

export function useWorkspaceDirectoryActions(params: {
  currentMemberRef: React.RefObject<TeamMember | null>;
  setCurrentMember: React.Dispatch<React.SetStateAction<TeamMember | null>>;
  setTeamMembers: React.Dispatch<React.SetStateAction<TeamMember[]>>;
  setRoles: React.Dispatch<React.SetStateAction<RoleDefinition[]>>;
  setSettings: React.Dispatch<React.SetStateAction<WorkspaceSettings>>;
  refreshWorkspace: () => Promise<void>;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
}) {
  const {
    currentMemberRef,
    setCurrentMember,
    setTeamMembers,
    setRoles,
    setSettings,
    refreshWorkspace,
    pushToast,
  } = params;

  const createEmployeeAccount = useCallback(
    async (
      input: CreateUserInput
    ): Promise<{ user: TeamMember; temporaryPassword?: string } | null> => {
      const res = await createEmployeeAccountAction(input);
      if (!res.ok) {
        pushToast({
          title: 'Create employee failed',
          description: res.error,
          variant: 'danger',
        });
        return null;
      }
      setTeamMembers((prev) =>
        [...prev, res.data.user].sort((a, b) => a.name.localeCompare(b.name))
      );
      setRoles((prev) =>
        prev.map((r) =>
          r.id === res.data.user.roleId
            ? { ...r, userCount: r.userCount + 1 }
            : r
        )
      );
      pushToast({
        title: `${res.data.user.name} account created`,
        variant: 'success',
      });
      return res.data;
    },
    [setTeamMembers, setRoles, pushToast]
  );

  const createUser = useCallback(
    async (input: CreateUserInput): Promise<TeamMember | null> => {
      const res = await createEmployeeAccount(input);
      return res ? res.user : null;
    },
    [createEmployeeAccount]
  );

  const resetEmployeePassword = useCallback(
    async (
      id: string,
      input: {
        password?: string;
        autoGenerate?: boolean;
        requirePasswordChange?: boolean;
      }
    ): Promise<{ user: TeamMember; temporaryPassword?: string } | null> => {
      const res = await resetEmployeePasswordAction(id, input);
      if (!res.ok) {
        pushToast({
          title: 'Password reset failed',
          description: res.error,
          variant: 'danger',
        });
        return null;
      }
      setTeamMembers((prev) =>
        prev.map((m) => (m.id === id ? res.data.user : m))
      );
      pushToast({
        title: `Password reset for ${res.data.user.name}`,
        variant: 'success',
      });
      return res.data;
    },
    [setTeamMembers, pushToast]
  );

  const updateUser = useCallback(
    async (id: string, updates: UpdateUserInput): Promise<TeamMember | null> => {
      const res = await updateTeamMemberAction(id, updates);
      if (!res.ok) {
        pushToast({
          title: 'User update denied',
          description: res.error,
          variant: 'danger',
        });
        return null;
      }
      setTeamMembers((prev) => prev.map((m) => (m.id === id ? res.data : m)));
      if (currentMemberRef.current?.id === id) {
        if (updates.roleId && updates.roleId !== currentMemberRef.current.roleId) {
          await refreshWorkspace();
        } else {
          setCurrentMember((prev) =>
            prev
              ? { ...res.data, permissions: res.data.permissions ?? prev.permissions }
              : res.data
          );
        }
      }
      pushToast({ title: 'User updated', variant: 'success' });
      return res.data;
    },
    [currentMemberRef, setCurrentMember, setTeamMembers, refreshWorkspace, pushToast]
  );

  const deleteUser = useCallback(
    async (
      id: string,
      options?: {
        reassignToUserId?: string | null;
        acknowledgeOutstanding?: boolean;
      }
    ): Promise<boolean> => {
      const res = await deleteTeamMemberAction(id, options);
      if (!res.ok) {
        pushToast({
          title: 'Delete user denied',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }
      setTeamMembers((prev) => prev.filter((m) => m.id !== id));
      pushToast({
        title: 'User soft-deleted safely',
        description: 'Historical projects, tasks, and audit logs were preserved.',
        variant: 'warning',
      });
      return true;
    },
    [setTeamMembers, pushToast]
  );

  const createRole = useCallback(
    async (input: {
      name: string;
      description: string;
      permissions?: PermissionKey[];
      duplicateFromRoleId?: string;
    }): Promise<RoleDefinition | null> => {
      const res = await createRoleAction({
        name: input.name,
        description: input.description,
        permissions: input.permissions,
        cloneFromRoleId: input.duplicateFromRoleId,
      });
      if (!res.ok) {
        pushToast({
          title: 'Create role denied',
          description: res.error,
          variant: 'danger',
        });
        return null;
      }
      setRoles((prev) => [...prev, res.data]);
      pushToast({
        title: `Role "${res.data.name}" created`,
        variant: 'success',
      });
      return res.data;
    },
    [setRoles, pushToast]
  );

  const updateRole = useCallback(
    async (
      id: string,
      updates: {
        name?: string;
        description?: string;
        permissions?: PermissionKey[];
      }
    ): Promise<RoleDefinition | null> => {
      const res = await updateRolePermissionsAction(
        id,
        updates.permissions ?? [],
        updates.description
      );
      if (!res.ok) {
        pushToast({
          title: 'Role update denied',
          description: res.error,
          variant: 'danger',
        });
        return null;
      }
      setRoles((prev) => prev.map((r) => (r.id === id ? res.data : r)));
      if (currentMemberRef.current?.roleId === id) {
        setCurrentMember((prev) =>
          prev ? { ...prev, permissions: res.data.permissions } : null
        );
      }
      pushToast({ title: `Role "${res.data.name}" saved`, variant: 'success' });
      return res.data;
    },
    [currentMemberRef, setCurrentMember, setRoles, pushToast]
  );

  const deleteRole = useCallback(
    async (id: string): Promise<boolean> => {
      const res = await deleteRoleAction(id);
      if (!res.ok) {
        pushToast({
          title: 'Delete role denied',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }
      setRoles((prev) => prev.filter((r) => r.id !== id));
      pushToast({ title: 'Custom role deleted', variant: 'warning' });
      return true;
    },
    [setRoles, pushToast]
  );

  const updateProfile = useCallback(
    async (updates: {
      name?: string;
      roleTitle?: string;
      location?: string;
      bio?: string;
      availability?: TeamMember['availability'];
    }): Promise<boolean> => {
      const res = await updateMyProfileAction(updates);
      if (!res.ok) {
        pushToast({
          title: 'Profile update denied',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }
      setCurrentMember(res.data);
      setTeamMembers((prev) =>
        prev.map((m) => (m.id === res.data.id ? res.data : m))
      );
      pushToast({ title: 'Profile updated', variant: 'success' });
      return true;
    },
    [setCurrentMember, setTeamMembers, pushToast]
  );

  const updateSettings = useCallback(
    async (updates: Partial<WorkspaceSettings>): Promise<boolean> => {
      const res = await updateWorkspaceSettingsAction(updates);
      if (!res.ok) {
        pushToast({
          title: 'Settings update denied',
          description: res.error,
          variant: 'danger',
        });
        return false;
      }
      setSettings(res.data);
      pushToast({ title: 'Workspace settings saved', variant: 'success' });
      return true;
    },
    [setSettings, pushToast]
  );

  return {
    createEmployeeAccount,
    createUser,
    resetEmployeePassword,
    updateUser,
    deleteUser,
    createRole,
    updateRole,
    deleteRole,
    updateProfile,
    updateSettings,
  };
}
