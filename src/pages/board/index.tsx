import { ActionLink, Button, Empty, LinkedRow, PageTitle, Search, Segmented, Select } from '../../shared/ui';
import { categoryKey, TaskCategoryLabel, taskCategories } from '../../entities/task-category';
import { TaskCard, TaskDue, TaskStatus, columns, priorityOrder } from '../../entities/task';
import { useWorkspaceView } from '../../entities/workspace';
import { TaskCategoriesButton } from '../../features/task-categories';
import { useTaskWorkflow } from '../../features/task-workflow';
import { date } from '../../shared/lib/format';
import { replaceRoute } from '../../shared/lib/router';

type StatusFilter = 'all' | (typeof columns)[number][0];
type View = 'board' | 'list';
const viewKey = 'mognum-task-view';

function initialView(): View {
  try {
    const preference = localStorage.getItem(viewKey);
    if (preference === 'list' || preference === 'board') return preference;
  } catch {}
  return matchMedia('(max-width: 700px)').matches ? 'list' : 'board';
}

export function BoardPage({ id, query: routeQuery }: { id?: string; query?: string }) {
  const { snapshot, userName } = useWorkspaceView();
  const path = '#board' + (id ? '/' + id : '');
  const boardHref = path + (routeQuery ? '?' + routeQuery : '');
  const task = useTaskWorkflow(undefined, boardHref);
  const archived = id === 'archive';
  const params = new URLSearchParams(routeQuery);
  const statusFilter = params.get('status') ?? (id === 'free' ? 'backlog' : id);
  const selected = columns.find(([key]) => key === statusFilter);
  const status = selected?.[0] ?? 'all';
  const mine = params.has('mine') ? params.get('mine') === '1' : id === 'mine';
  const search = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const viewParam = params.get('view');
  const view: View = viewParam === 'board' || viewParam === 'list'
    ? viewParam
    : columns.some(([key]) => key === id) || id === 'free' ? 'board' : initialView();
  const query = search.trim().toLocaleLowerCase('ru');
  const tasks = snapshot.tasks
    .filter(
      (t) =>
        Boolean(t.archivedAt) === archived &&
        (!mine || t.assignee === snapshot.user.id) &&
        (!selected || selected[2].includes(t.status)) &&
        (!category || categoryKey(t.tag) === category) &&
        (!query ||
          [t.number, t.title, t.summary, t.tag].some((value) =>
            value.toLocaleLowerCase('ru').includes(query),
          )),
    )
    .sort((a, b) =>
      archived
        ? (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '') || priorityOrder(a, b)
        : priorityOrder(a, b),
    );

  function setFilter(key: string, value: string) {
    if (value) params.set(key, value);
    else params.delete(key);
    const query = params.toString();
    replaceRoute(path + (query ? '?' + query : ''));
  }

  function clearFilters() {
    params.delete('q');
    params.delete('category');
    params.set('status', 'all');
    params.set('mine', '0');
    replaceRoute(path + '?' + params);
  }

  function taskHref(id: number) {
    return '#task/' + id + '?' + new URLSearchParams({ from: boardHref });
  }

  function changeView(next: View) {
    setFilter('view', next);
    try {
      localStorage.setItem(viewKey, next);
    } catch {}
  }

  return (
    <>
      <PageTitle
        title={archived ? 'Архив задач' : 'Задачи'}
        action={
          <div className="actions">
            <ActionLink
              className="board-archive-link"
              variant="quiet"
              icon={archived ? 'back' : 'archive'}
              href={archived ? '#board' : '#board/archive'}
            >
              {archived ? 'К задачам' : 'Архив задач'}
            </ActionLink>
            {!archived && (
              <Button variant="primary" onClick={task.newTask}>
                Новая задача
              </Button>
            )}
          </div>
        }
      />
      {!archived && (
        <div className="board-toolbar">
          <div className="board-status-controls">
            <Segmented<StatusFilter>
              className="board-status-switch"
              label="Статус задачи"
              items={[
                ['all', 'Все'],
                ...columns.map(([key, label]) => [key, label] as const),
              ]}
              value={status}
              onChange={(value) => setFilter('status', value)}
            />
            <Button
              className="board-mine"
              variant="quiet"
              aria-pressed={mine}
              onClick={() => setFilter('mine', mine ? '0' : '1')}
            >
              Мои
            </Button>
          </div>
          <Segmented
            label="Вид задач"
            value={view}
            onChange={changeView}
            items={[
              ['board', 'Доска', 'board'],
              ['list', 'Список', 'list'],
            ]}
          />
        </div>
      )}
      <div className="board-toolbar board-filter-row">
        <Search
          label="Найти задачу"
          placeholder="Номер или название"
          value={search}
          onChange={(event) => setFilter('q', event.target.value)}
        />
        <div className="board-category-filter">
          <Select
            name="category"
            label="Категория"
            hideLabel
            options={[
              ['', 'Все категории'],
              ...taskCategories(snapshot).map((item) => [categoryKey(item.name), item.name] as const),
            ]}
            value={category}
            onChange={(value) => setFilter('category', value)}
          />
          {!archived && <TaskCategoriesButton />}
        </div>
      </div>
      {!tasks.length && (archived || mine || status !== 'all' || query || category || view === 'list') ? (
        <div className="board-empty">
          <Empty>{archived ? 'Архивных задач по этому запросу нет.' : 'В этой подборке задач нет.'}</Empty>
          {(mine || status !== 'all' || query || category) && (
            <Button onClick={clearFilters}>Сбросить фильтры</Button>
          )}
        </div>
      ) : archived || view === 'list' ? (
        <ul
          className="linked-rows board-task-list"
          aria-label={archived ? 'Архивные задачи' : 'Список задач'}
        >
          {tasks.map((item) => (
            <LinkedRow
              key={item.id}
              href={taskHref(item.id)}
              title={item.title}
              meta={
                <>
                  <span>{item.number}</span>
                  <TaskCategoryLabel name={item.tag} snapshot={snapshot} />
                  {item.assignee && <span>{userName(item.assignee)}</span>}
                  <TaskDue task={item} />
                </>
              }
              aside={
                archived && item.archivedAt ? (
                  <time dateTime={item.archivedAt}>{date(item.archivedAt)}</time>
                ) : (
                  <TaskStatus task={item} />
                )
              }
            />
          ))}
        </ul>
      ) : (
        <div className="board" data-scope={selected ? 'free' : 'all'}>
          {(selected ? [selected] : columns).map(([key, label, states]) => {
            const items = tasks.filter((t) => states.includes(t.status));
            return (
              <section className="column" data-col={key} key={key} aria-label={label}>
                <div className="column-head">
                  <h2>{label}</h2>
                  <span className="count">{items.length}</span>
                </div>
                <div className="cards">
                  {items.length ? (
                    items.map((item) => <TaskCard key={item.id} task={item} href={taskHref(item.id)} />)
                  ) : (
                    <Empty>Пока пусто</Empty>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
