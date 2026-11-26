import { api } from '../../shared/api/client';
import type { Priority, Task, TaskAction, TaskStatus, User } from '../../shared/api/contracts';
import type { StatusTone } from '../../shared/ui';

export const statuses = {
  backlog: ['Доступна', 'quiet'],
  active: ['В работе', 'cyan'],
  review: ['Ожидает ревью', 'pending'],
  draft: ['Черновик PR', 'quiet'],
  checks: ['Ожидает проверки GitHub', 'pending'],
  changes: ['На доработке', 'bad'],
  closed: ['PR закрыт', 'bad'],
  behind: ['Обновите ветку', 'warn'],
  stale: ['Нужна сверка GitHub', 'warn'],
  approved: ['Одобрено, ожидает слияния', 'good'],
  done: ['Готово', 'good'],
  released: ['В релизе', 'good'],
  incident: ['Слияние требует разбора', 'bad'],
} satisfies Record<TaskStatus, readonly [text: string, tone: StatusTone]>;

export type TaskColumn = 'backlog' | 'active' | 'review' | 'done';

type ColumnDescription = readonly [TaskColumn, string, readonly TaskStatus[]];

export const columns: readonly [ColumnDescription, ...ColumnDescription[]] = [
  ['backlog', 'Свободные', ['backlog']],
  ['active', 'В работе', ['active', 'draft', 'behind', 'changes', 'closed']],
  ['review', 'На проверке', ['review', 'checks', 'stale', 'approved', 'incident']],
  ['done', 'Готово', ['done', 'released']],
];

export const priorityLabels = { low:'Низкий', normal:'Обычный', high:'Высокий' } satisfies Record<Priority, string>;
const priorityRank = { low:0, normal:1, high:2 };

// Ближайшие и просроченные сроки идут первыми. Задачи без срока идут в конце.
export const priorityOrder = (a: Task, b: Task) =>
  (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99') ||
  (priorityRank[b.priority] ?? 1) - (priorityRank[a.priority] ?? 1) ||
  b.id - a.id;

export function isProtectedReviewFor(task: Task, user: User) {
  return ['owner', 'tech'].includes(user.role) && task.assignee !== user.id &&
    !!task.protectedChanges.length && (task.pr?.state === 'open' || !!task.pr?.merged);
}

export function hasInboxReview(task: Task, user: User) {
  return !task.archivedAt && !!task.reviewRef &&
    (isProtectedReviewFor(task, user) || ['review', 'approved', 'changes', 'incident'].includes(task.status) ||
      (task.status === 'stale' && task.pr?.checks === 'passed' && !task.pr.draft) || !!task.completed?.approval);
}
export function canEditTaskDescription(task: Task, user: User) {
  return (
    ['owner', 'lead'].includes(user.role) ||
    (task.author === user.id && !task.pr && (!task.assignee || task.assignee === user.id))
  );
}

export function canReviewTask(task: Task, user: User) {
  const tech = ['owner', 'tech'].includes(user.role);
  if (task.assignee === user.id) return false;
  return task.route === 'technical'
    ? tech
    : tech || user.role === 'lead' || task.reviewer === user.id;
}
export const changeTask = (task: Task, action: TaskAction, data: Record<string, unknown> = {}) =>
  api(`/tasks/${task.id}/${action}`, { ...data, rev: task.rev });
export function applicableReviews(task: Task) {
  return task.reports.filter(
    (report) =>
      report.kind === 'review' &&
      report.verdict === 'pass' &&
      report.head === task.pr?.head &&
      report.base === task.pr?.baseHead,
  );
}
