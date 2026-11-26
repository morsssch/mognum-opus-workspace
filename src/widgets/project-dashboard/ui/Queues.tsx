import { TaskCategoryLabel } from '../../../entities/task-category';
import { useWorkspaceView } from '../../../entities/workspace';
import { TaskStatus } from '../../../entities/task';
import { LinkedRow, StatusLabel, TextLink } from '../../../shared/ui';
import type { DashboardModel } from '../model';
import { DashboardPanel } from './atoms';

function TaskQueue({
  title,
  entries,
  href,
  link,
  review = false,
}: {
  title: string;
  entries: DashboardModel['available'];
  href: string;
  link: string;
  review?: boolean;
}) {
  const { snapshot } = useWorkspaceView();
  if (!entries.items.length) return null;
  return (
    <DashboardPanel
      title={title}
      icon={review ? 'review' : 'inbox'}
      action={
        <TextLink href={href}>
          {link}
          {entries.total > entries.items.length && ` (${entries.total})`}
        </TextLink>
      }
    >
      <ul className="linked-rows">
        {entries.items.map((task) => (
          <LinkedRow
            key={task.id}
            href={`#task/${task.id}`}
            title={task.title}
            aside={
              review ? (
                <TaskStatus task={task} />
              ) : task.priority === 'high' ? (
                <StatusLabel tone="priority">Высокий приоритет</StatusLabel>
              ) : undefined
            }
            meta={
              <>
                <span>{task.number}</span>
                <TaskCategoryLabel name={task.tag} snapshot={snapshot} />
              </>
            }
          />
        ))}
      </ul>
    </DashboardPanel>
  );
}

export function Queues({ model }: { model: Pick<DashboardModel, 'available' | 'review'> }) {
  return (
    <>
      <TaskQueue title="Моё ревью" entries={model.review} href="#review" link="Очередь ревью" review />
      <TaskQueue title="Свободные задачи" entries={model.available} href="#board/free" link="Все свободные" />
    </>
  );
}
