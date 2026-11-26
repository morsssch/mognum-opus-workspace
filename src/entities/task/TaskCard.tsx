import type { Task } from '../../shared/api/contracts';
import { StatusLabel } from '../../shared/ui';
import { useWorkspaceView } from '../workspace/@x/task';
import { TaskCategoryLabel } from '../task-category/@x/task';
import { Avatar, TaskDue, TaskStatus } from './ui';

export function TaskCard({
  task,
  showStatus = false,
  href = '#task/' + task.id,
}: { task: Task; showStatus?: boolean; href?: string }) {
  const { snapshot, userName } = useWorkspaceView();
  const assignee = task.assignee ? userName(task.assignee) : '';
  const mine = task.assignee === snapshot.user.id;

  return (
    <a href={href} className="task-card">
      <div className="task-card-body">
        <div className="task-card-meta">
          <span className="task-card-number">{task.number}</span>
          {task.tag && (
            <TaskCategoryLabel name={task.tag} snapshot={snapshot} />
          )}
        </div>
        <h3>{task.title}</h3>
        {task.summary && <p className="task-card-description">{task.summary}</p>}
        {task.priority === 'high' && <StatusLabel tone="priority">Высокий приоритет</StatusLabel>}
        {showStatus && <TaskStatus task={task} />}
        {(assignee || task.due) && (
          <div className="task-card-people">
            {assignee && (
              <span className="task-card-assignee">
                <Avatar name={assignee} />
                {mine ? 'Вы' : assignee}
              </span>
            )}
            <TaskDue task={task} />
          </div>
        )}
      </div>
    </a>
  );
}
