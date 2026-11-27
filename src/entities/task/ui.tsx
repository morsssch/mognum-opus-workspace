import { DisclosureSummary, StatusLabel, Markdown, ExternalLink, Icon } from '../../shared/ui/index';
import { date, dueDate, shortSha } from '../../shared/lib/format';
import { statuses } from './model';
import type { Task, TaskReport } from '../../shared/api/contracts';
import { useWorkspaceView } from '../workspace/@x/task';

export const TaskStatus = ({ task }: { task: Task }) => (
  <StatusLabel tone={statuses[task.status][1]}>
    {task.status === 'checks' && task.pr?.checks === 'disabled' ? 'GitHub проверяет возможность слияния' : statuses[task.status][0]}
  </StatusLabel>
);
export function TaskDue({ task }: { task: Task }) {
  if (!task.due) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const overdue = !task.archivedAt && !task.completed && new Date(task.due + 'T00:00:00') < today;
  return (
    <time className="task-due" dateTime={task.due} data-overdue={overdue || undefined}>
      <Icon name={overdue ? 'warning' : 'calendar'} size={16} />
      {overdue ? 'Просрочено' : 'До'} {dueDate(task.due)}
    </time>
  );
}
export const Avatar = ({ name }: { name: string }) => (
  <span className="avatar" aria-hidden="true">
    {name.trim().slice(0, 1).toUpperCase()}
  </span>
);
export function PRLink({ number }: { number: number }) {
  const { snapshot, repoUrl } = useWorkspaceView();
  return snapshot.demo ? (
    <>PR #{number}</>
  ) : (
    <ExternalLink href={repoUrl + '/pull/' + number}>PR #{number}</ExternalLink>
  );
}
export function Report({ report: r }: { report: TaskReport }) {
  const { userName } = useWorkspaceView();
  return (
    <details className="details">
      <DisclosureSummary>
        {r.kind === 'review'
          ? 'Ревью агента — ' + (r.verdict === 'pass' ? 'без замечаний' : 'нужны правки')
          : 'Отчёт агента'}{' '}
        <small>{date(r.at)}</small>
      </DisclosureSummary>
      <p className="muted small">
        {userName(r.by)}
        {r.label && ' — ' + r.label} — {shortSha(r.head)}
      </p>
      <Markdown source={r.body} />
      {r.checks && (
        <>
          <h3>Что проверено</h3>
          <p className="prose">{r.checks}</p>
        </>
      )}
      {r.decisions && (
        <>
          <h3>Решения</h3>
          <p className="prose">{r.decisions}</p>
        </>
      )}
    </details>
  );
}
