import { InboxEntryTitle } from '../../shared/ui/InboxEntryTitle';
import { canReviewTask, isProtectedReviewFor, TaskStatus } from '../../entities/task';
import { useWorkspaceView } from '../../entities/workspace';
import { useMarkInboxSeen } from '../../features/inbox-decisions';
import { useTaskWorkflow } from '../../features/task-workflow';
import type { Task } from '../../shared/api/contracts';
import { ActionLink, Button } from '../../shared/ui';

export function ReviewEntry({ task, unread }: { task: Task; unread?: boolean }) {
  const { snapshot, userName } = useWorkspaceView();
  const { review } = useTaskWorkflow(task);
  const markSeen = useMarkInboxSeen();
  const protectedAlert = isProtectedReviewFor(task, snapshot.user);
  const canDecide = !!task.reviewRef && !task.syncError && !task.pr?.draft && canReviewTask(task, snapshot.user) &&
    ['review', 'approved', 'changes', 'checks'].includes(task.status) && task.pr?.state === 'open';

  return (
    <article className="inbox-item entry-row">
      <div className="entry-main">
        <InboxEntryTitle unread={unread}>{task.title}</InboxEntryTitle>
        <div className="entry-meta">
          <span className="entry-kind">{protectedAlert ? 'Защищённые файлы' : 'Ревью'}</span>
          <span>{task.number}</span>
          <span>{userName(task.assignee)}</span>
        </div>
      </div>
      <div className="entry-row-actions">
        <TaskStatus task={task} />
        {canDecide ? (
          <Button variant="secondary" onClick={() => {
            markSeen('review', task.id);
            review();
          }} aria-label={'Просмотреть ревью · ' + task.title}>Просмотреть</Button>
        ) : (
          <ActionLink variant="secondary" href={'#task/' + task.id} onClick={() => markSeen('review', task.id)}
            aria-label={'Просмотреть задачу · ' + task.title}>Просмотреть</ActionLink>
        )}
      </div>
    </article>
  );
}
