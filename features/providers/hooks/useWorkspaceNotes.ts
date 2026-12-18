'use client';

import { useCallback, useState } from 'react';
import {
  createNoteAction,
  deleteNoteAction,
  updateNoteAction,
} from '@/features/tasks/actions';
import type { WorkspaceNote } from '@/types';
import type {
  NoteUpdateInput,
  ToastMessage,
} from '../types/workspace-context.types';
import { useSyncedRef } from './useSyncedRef';

export function useWorkspaceNotes(
  initialNotes: WorkspaceNote[],
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void
) {
  const [notes, setNotes] = useState<WorkspaceNote[]>(initialNotes);
  const notesRef = useSyncedRef(notes);

  const addNote = useCallback(
    async (input: {
      title: string;
      content: string;
      projectId?: string | null;
      taskId?: string | null;
      mentionedUserId?: string | null;
      pinned?: boolean;
    }): Promise<WorkspaceNote | null> => {
      const res = await createNoteAction(input);
      if (!res.ok) {
        pushToast({
          title: 'Unable to save note',
          description: res.error,
          variant: 'danger',
        });
        return null;
      }
      setNotes((prev) => [res.data, ...prev]);
      pushToast({ title: 'Note saved', variant: 'success' });
      return res.data;
    },
    [pushToast]
  );

  const updateNote = useCallback(
    async (id: string, updates: NoteUpdateInput) => {
      setNotes((prev) =>
        prev.map((n) =>
          n.id === id
            ? {
                ...n,
                ...updates,
                projectId:
                  updates.projectId === null
                    ? undefined
                    : (updates.projectId ?? n.projectId),
                taskId:
                  updates.taskId === null
                    ? undefined
                    : (updates.taskId ?? n.taskId),
                mentionedUserId:
                  updates.mentionedUserId === null
                    ? undefined
                    : (updates.mentionedUserId ?? n.mentionedUserId),
              }
            : n
        )
      );
      const res = await updateNoteAction(id, updates);
      if (!res.ok) {
        pushToast({
          title: 'Note update blocked',
          description: res.error,
          variant: 'danger',
        });
        return;
      }
      setNotes((prev) => prev.map((n) => (n.id === id ? res.data : n)));
    },
    [pushToast]
  );

  const deleteNote = useCallback(
    async (id: string) => {
      const previous = notesRef.current.find((n) => n.id === id);
      setNotes((prev) => prev.filter((n) => n.id !== id));
      pushToast({ title: 'Note deleted', variant: 'warning' });
      if (id.startsWith('temp-')) return;

      void deleteNoteAction(id).then((res) => {
        if (!res.ok && previous) {
          setNotes((prev) => [previous, ...prev]);
          pushToast({
            title: 'Delete blocked',
            description: res.error,
            variant: 'danger',
          });
        }
      });
    },
    [notesRef, pushToast]
  );

  return { notes, setNotes, addNote, updateNote, deleteNote };
}
