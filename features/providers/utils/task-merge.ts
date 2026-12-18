import type { Project, Task, TeamMember } from '@/types';
import type { CreateTaskInput } from '../types/workspace-context.types';

export function mergeUpdatedTaskPayload(existing: Task, incoming: Task): Task {
  if (incoming.detailsLoaded || !existing.detailsLoaded) {
    return incoming;
  }

  const attachmentCount = incoming.attachmentCount ?? existing.attachments.length;
  const commentCount = incoming.commentCount ?? existing.comments.length;
  const historyCount = incoming.historyCount ?? existing.history.length;
  const countsMatch =
    existing.attachments.length === attachmentCount &&
    existing.comments.length === commentCount &&
    existing.history.length === historyCount;

  return {
    ...incoming,
    attachments: existing.attachments,
    comments: existing.comments,
    history: existing.history,
    detailsLoaded: countsMatch,
  };
}

export function upsertTasksList(prev: Task[], items: Task[]): Task[] {
  if (items.length === 0) return prev;
  const byId = new Map(items.map((item) => [item.id, item]));
  const updated = prev.map((existing) => byId.get(existing.id) ?? existing);
  const existingIds = new Set(prev.map((t) => t.id));
  const newOnes = items.filter((item) => !existingIds.has(item.id));
  return newOnes.length > 0 ? [...newOnes, ...updated] : updated;
}

export function buildOptimisticTask(params: {
  input: CreateTaskInput;
  project: Project | undefined;
  currentMember: TeamMember | null;
  existingProjectTaskCount: number;
}): Task {
  const { input, project, currentMember, existingProjectTaskCount } = params;
  const actorId = currentMember?.id ?? '';
  const tempId = `temp-task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const tempCode = `${project?.code ?? 'TSK'}-${101 + existingProjectTaskCount}`;
  const nowIso = new Date().toISOString();

  return {
    id: tempId,
    code: tempCode,
    title: input.title.trim(),
    description: input.description.trim(),
    projectId: input.projectId,
    assignedById: actorId,
    assigneeId: input.assigneeId || actorId,
    priority: input.priority,
    status: input.status,
    startDate: input.startDate,
    dueDate: input.dueDate,
    plannedDate: input.plannedDate ?? input.startDate,
    taskSource:
      currentMember?.systemRole === 'EMPLOYEE'
        ? 'SELF_ASSIGNED'
        : 'ADMIN_ASSIGNED',
    estimatedMinutes: input.estimatedMinutes ?? null,
    plannerNotes: input.plannerNotes ?? '',
    createdAt: nowIso,
    attachments: input.attachments ?? [],
    comments: [],
    history: [
      {
        id: `temp-hist-${Date.now()}`,
        actorId,
        action: `Created task (${input.status})`,
        timestamp: nowIso,
      },
    ],
  };
}
