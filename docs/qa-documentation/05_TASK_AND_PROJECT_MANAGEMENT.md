# 05 — Task & Project Management Documentation (`task-tracker`)

## 1. Overview & Architecture

Core operational work in ArthoVista Workspace revolves around **Projects**, **Tasks**, **My Day Daily Planning**, **Team Calendar**, **Workspace Notes / Notepad**, **Attachments**, **Comments & Replies**, and **Task History**.

All Server Actions live in [`features/tasks/actions/`](file:///Users/lalit-m4/arthovista/task-tracker/features/tasks/actions) (11 files) and [`features/projects/actions/`](file:///Users/lalit-m4/arthovista/task-tracker/features/projects/actions) (6 files), backed by repository/service layers, Zod validation schemas, and SQL scope predicates (`buildProjectScopeWhere`, `buildTaskScopeWhere`) in [`lib/rbac.ts`](file:///Users/lalit-m4/arthovista/task-tracker/lib/rbac.ts#L705-L764).

---

## 2. Pages, Routes & Components

| Route | Component | Who Can Access | Purpose & Key Capabilities |
|---|---|---|---|
| `/dashboard` | `OverviewClient` | All authenticated users | Executive/personal KPI summary, recent projects, upcoming deadlines, quick task creation. |
| `/dashboard/tasks` | `TasksWorkspace` | Holders of `tasks.view` (`ADMIN`, `MANAGER`, `TEAM_LEAD`, `EMPLOYEE`, `VIEWER`, authorized custom roles) | Full List & Kanban board views, search/filter by project/status/priority/assignee, quick add, employee daily summary panel (`TaskEmployeeSummariesPanel`), sticky `TaskNotepad`, formula-safe CSV export, opens `TaskDetailsDrawer`. |
| `/dashboard/my-tasks` | `TasksWorkspace onlyMine` | Holders of `tasks.view` except `VIEWER` | Filtered to tasks assigned to the current user (`assigneeId === user.id`), inline quick-plan action. |
| `/dashboard/my-day` | `MyDayPlannerClient` | Holders of `tasks.view` except `VIEWER` | Daily planner scoped by `plannedDate` (`YYYY-MM-DD`), self-assigned daily task creation, carry-forward unfinished self-assigned tasks (`carryForwardTasksAction`), 7-day completion trend, daily history tab. |
| `/dashboard/calendar` | `CalendarClient` | Holders of `tasks.view` or `projects.view` | Month/Week/Day calendar plotting task due dates and project deadlines. *(Known UX issue: omitted from `Sidebar.tsx` links, reachable via Overview/Help; "Schedule Task" requires `tasks.create` rather than self-task permission).* |
| `/dashboard/projects` | `ProjectsClient` | Holders of `projects.view` | Grid/List project catalog, filter by department/status (`Active`, `Planning`, `On Hold`, `Completed`), `CreateProjectDialog` modal. |
| `/dashboard/projects/[id]` | `ProjectDetailClient` | Project-scoped `projects.view` (`canAccessProject`) | Project progress metrics, milestone/deadline header, `ProjectMembersPanel` (add/remove operational members), `ProjectTasksSection`, status updates. |

---

## 3. Data Visibility & Scope Enforcement (`lib/rbac.ts`)

### Project Visibility (`canAccessProject` & `buildProjectScopeWhere`, `lib/rbac.ts:554-588, 705-721`)
- **`ADMIN`:** All workspace projects.
- **`MANAGER`:** Projects where user is `ownerId`, `ProjectMember`, or `project.departmentId === user.departmentId`.
- **`TEAM_LEAD` / Custom Roles:** Only projects where user is `ownerId` or explicit `ProjectMember`.
- **`EMPLOYEE`:** Only projects where user is `ownerId`, `ProjectMember`, or has at least one assigned `Task` (`assignedTaskProjectIds`).
- **`VIEWER`:** Strictly explicit `ProjectMember` (never department-wide).

### Task Visibility & Edit/Delete Ownership (`lib/rbac.ts:590-699, 727-764`)
- **`ADMIN`:** All tasks; unrestricted CRUD.
- **`MANAGER`:** Tasks in owned/member/same-department projects + tasks assigned to/by self + tasks assigned to direct manager reports (`User.managerId === user.id`).
- **`TEAM_LEAD`:** Tasks in owned/member projects + own tasks + tasks assigned to direct team-lead reports (`User.teamLeadId === user.id`).
- **`EMPLOYEE`:** Only tasks where `assigneeId === user.id` OR `assignedById === user.id`. **Cannot view other employees' private tasks.**
- **`VIEWER`:** Read-only on tasks inside projects where user is `ProjectMember`.
- **Self-Assigned vs Admin/Manager-Assigned (`isSelfAssignedTask`, `lib/rbac.ts:652-699`):**
  - If `task.taskSource === 'ADMIN_ASSIGNED'`, an `EMPLOYEE` **cannot edit task details (title, priority, due date) or delete the task** — only status updates, notes/comments, and attachments on own tasks are allowed.
  - Self-assigned tasks (`taskSource === 'SELF_ASSIGNED'` where `assignedById === user.id && assigneeId === user.id`) can be created, edited, deleted, and carried forward by `EMPLOYEE` (auto-linked to a personal `__personal__` project created lazily by `findOrCreatePersonalProjectForUser`).

---

## 4. CRUD Operations, Field Validation & Business Rules

### A. Projects (`features/projects/services/project.service.ts`, `project-status.service.ts`)
- **Fields:** `name`, `code` (auto-derived monotonic/unique code), `description`, `departmentId`, `ownerId`, `status` (`Active | Planning | On Hold | Completed`), `startDate`, `deadline`, `memberIds`.
- **Business Rules:**
  - Owner and members must be `ACTIVE` and non-deleted (`deletedAt === null`).
  - `buildOperationalMemberList` filters `ADMIN` accounts out of operational `ProjectMember` assignments.
  - Only holders of `projects.delete` (`ADMIN` by default) can delete projects (`Cascade` deletes `ProjectMember` and `Task` rows unless restricted by `ProjectMilestone`/`PaymentSchedule`).
  - Mutations dispatch notifications: `PROJECT_MEMBER_ADDED`, `PROJECT_MEMBER_REMOVED`, `PROJECT_OWNER_CHANGED`, `PROJECT_COMPLETED`, `PROJECT_STATUS_CHANGED`.

### B. Tasks (`features/tasks/services/task.service.ts`, `task-status.service.ts`)
- **Fields:** `title`, `description`, `projectId`, `assigneeId`, `priority`, `status` (`Todo | In Progress | In Review | Completed | Blocked`), `startDate`, `dueDate`, `plannedDate`, `taskSource` (`ADMIN_ASSIGNED | SELF_ASSIGNED`).
- **Status Transitions:** Any valid status enum value is accepted (`updateTaskStatusSchema` does **not** enforce strict directed edges like `Todo -> In Progress` — e.g., `Todo -> Completed` or `Completed -> In Progress` are both permitted).
- **Completion Side Effects:**
  - Setting `status = 'Completed'` stamps `completedAt = new Date()` and dispatches `TASK_COMPLETED`.
  - Moving out of `'Completed'` clears `completedAt = null` and dispatches `TASK_REOPENED`.
- **Audit Trail:** Every create, status update, reassignment, edit, attachment, and comment creates a `TaskHistory` row + `AuditLog` entry.

### C. My Day & Carry Forward (`features/tasks/services/task-dashboard.service.ts`)
- `getMyDaySummaryAction`: Loads tasks planned for `plannedDate`, overdue tasks, and 7-day completion stats.
- `carryForwardTasksAction` (`carryForwardTasksService`): Clones selected unfinished `SELF_ASSIGNED` tasks to a target `plannedDate` with `carriedForwardFromId` set to the original task ID and generates a new unique `Task.code`.

### D. Comments & Replies (`features/tasks/actions/task-comments.actions.ts`)
- Supports top-level `TaskComment` (`kind` e.g. `admin_note`, optional `targetUserId` mention) and nested `TaskCommentReply`.
- **Known Permission Edge Case:** `task-comments.actions.ts:23,57` checks `if (user.roleName === 'VIEWER')` to block comments rather than checking a write permission, meaning custom read-only roles with `tasks.view` (without `tasks.edit`) can post comments unless restricted.

### E. File Attachments (`app/api/tasks/[id]/attachments/**`, `features/tasks/actions/task-attachments.actions.ts`)
- **Upload Endpoint:** `POST /api/tasks/[id]/attachments` accepts `multipart/form-data` or JSON base64.
- **Storage:** Stored directly as PostgreSQL `Bytes` in `TaskAttachment.fileData` (max payload 26 MB per `next.config.ts:8`) alongside `mimeType`, `size`, `uploadedById`.
- **Download/Preview:** `GET /api/tasks/[id]/attachments/[attachmentId]?mode=preview|download` enforces `requireAuth()` + `canAccessTask(user, task, project)` and logs `AuditLog`.
- **Known Edge Case:** Like comments, attachment upload checks `user.roleName === 'VIEWER'` rather than a granular write permission (`task-attachments.actions.ts:25,55`).

### F. Workspace Notes (`WorkspaceNote`, `features/tasks/actions/notes.actions.ts`)
- Personal/team sticky notes (`TaskNotepad`), pin toggle (`pinned`), optional `projectId`, `taskId`, and `mentionedUserId` linking.
