import { latest } from '../../entities/document';
import { canLeadApproveTask, canReviewTask, columns, priorityOrder } from '../../entities/task';
import type { Release, Snapshot, Task, TaskStatus } from '../../shared/api/contracts';

const needsAttention = new Set<TaskStatus>(['incident', 'changes', 'behind', 'stale', 'closed']);
const visibleTasks = 3;
const visibleDocuments = 3;

function taskOrder(a: Task, b: Task) {
  const attention = Number(needsAttention.has(b.status)) - Number(needsAttention.has(a.status));
  const priority = Number(b.priority === 'high') - Number(a.priority === 'high');
  const deadline = a.due && b.due ? a.due.localeCompare(b.due) : Number(!!b.due) - Number(!!a.due);
  return attention || priority || deadline || b.id - a.id;
}

export function projectDashboard(snapshot: Snapshot) {
  const { user, docs } = snapshot;
  const tasks = snapshot.tasks.filter((task) => !task.archivedAt);
  const own = tasks.filter((task) => task.assignee === user.id && !task.completed).sort(taskOrder);
  const available = tasks.filter((task) => task.status === 'backlog').sort(priorityOrder);
  const review = tasks
    .filter((task) => task.status === 'review' && (canReviewTask(task, user) || canLeadApproveTask(task, snapshot)))
    .sort(taskOrder);
  const counts = columns.map(([id, label, states]) => ({
    id,
    label,
    count: tasks.filter((task) => states.includes(task.status)).length,
  }));
  const recentDocs = docs
    .map((document) => ({ document, version: latest(document) }))
    .sort((a, b) => b.version.at.localeCompare(a.version.at) || b.document.id - a.document.id);
  const integrated = snapshot.tasks
    .flatMap((task) =>
      task.completed && !task.completed.release ? [{ task, completed: task.completed }] : [],
    )
    .sort((a, b) => b.completed.at.localeCompare(a.completed.at))[0];
  const releases = snapshot.tasks.flatMap((task) =>
    task.completed?.release ? [task.completed.release] : [],
  );
  const release = [snapshot.latestRelease, ...releases]
    .filter((value): value is Release => !!value)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  return {
    current: own[0],
    otherOwn: Math.max(0, own.length - 1),
    available: { items: available.slice(0, visibleTasks), total: available.length },
    review: { items: review.slice(0, visibleTasks), total: review.length },
    total: tasks.length,
    counts,
    release,
    integrated,
    recentDocs: recentDocs.slice(0, visibleDocuments),
  };
}

export type DashboardModel = ReturnType<typeof projectDashboard>;
