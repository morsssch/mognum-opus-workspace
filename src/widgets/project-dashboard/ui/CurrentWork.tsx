import { TaskCategoryLabel } from '../../../entities/task-category';
import { useWorkspaceView } from '../../../entities/workspace';
import { TaskStatus } from '../../../entities/task';
import { dueDate } from '../../../shared/lib/format';
import { ActionLink, Button, StatusLabel, TextLink } from '../../../shared/ui';
import type { DashboardModel } from '../model';
import { DashboardPanel } from './atoms';

export function CurrentWork({
  model,
  onCreate,
}: {
  model: Pick<DashboardModel, 'current' | 'otherOwn' | 'available' | 'total'>;
  onCreate: () => void;
}) {
  const { current, otherOwn, available, total } = model;
  const { snapshot } = useWorkspaceView();
  const title =
    current?.title ??
    (available.total ? 'Выберите задачу' : total ? 'У вас нет активной задачи' : 'Задач пока нет');
  const summary = current
    ? current.summary
    : available.total
      ? 'В карточке есть описание, критерии и инструкция для агента.'
      : total
        ? 'Свободных задач сейчас нет. На доске видна работа всей команды.'
        : 'Создайте первую карточку, чтобы команда могла взять её в работу.';

  return (
    <DashboardPanel
      title="Моя задача"
      className="dashboard-current"
      icon="review"
      action={otherOwn > 0 && <TextLink href="#board/mine">Все мои задачи</TextLink>}
    >
      <div className="dashboard-current-content">
        <div className="dashboard-current-copy">
          <h3>{title}</h3>
          {summary && <p className="dashboard-task-description">{summary}</p>}
          {current && (
            <div className="row-meta">
              <span>{current.number}</span>
              <TaskCategoryLabel name={current.tag} snapshot={snapshot} />
              {current.status !== 'active' && <TaskStatus task={current} />}
              {current.priority === 'high' && <StatusLabel tone="priority">Высокий приоритет</StatusLabel>}
              {current.due && (
                <span>
                  До <time dateTime={current.due}>{dueDate(current.due)}</time>
                </span>
              )}
            </div>
          )}
        </div>
        <div className="dashboard-current-action">
          {current ? (
            <ActionLink variant="primary" icon="arrow" href={`#task/${current.id}`}>
              Открыть задачу
            </ActionLink>
          ) : total ? (
            <ActionLink variant="primary" icon="arrow" href={available.total ? '#board/free' : '#board'}>
              {available.total ? 'Свободные задачи' : 'Вся доска'}
            </ActionLink>
          ) : (
            <Button variant="primary" onClick={onCreate}>
              Новая задача
            </Button>
          )}
        </div>
      </div>
    </DashboardPanel>
  );
}
