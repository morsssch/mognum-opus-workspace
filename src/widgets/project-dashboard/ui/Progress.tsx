import { TextLink } from '../../../shared/ui';
import type { DashboardModel } from '../model';
import { DashboardPanel } from './atoms';

export function Progress({ model }: { model: Pick<DashboardModel, 'counts' | 'total'> }) {
  if (!model.total) return null;
  return (
    <DashboardPanel
      title="Задачи по статусам"
      icon="board"
      action={<TextLink href="#board">Вся доска</TextLink>}
    >
      <ul className="dashboard-counts">
        {model.counts.map(({ id, label, count }) => (
          <li key={id}>
            <a href={`#board/${id}`}>
              <strong>{count}</strong>
              <span>{label}</span>
            </a>
          </li>
        ))}
      </ul>
    </DashboardPanel>
  );
}
