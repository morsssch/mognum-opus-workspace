import { useState } from 'react';
import type { Task } from '../../shared/api/contracts';
import {
  Button,
  DisclosureSummary,
  Empty,
  Fact,
  Icon,
  Markdown,
  PageTitle,
  Search,
  StatusLabel,
  TextLink,
} from '../../shared/ui';
import { date, shortSha } from '../../shared/lib/format';
import { useWorkspaceView } from '../../entities/workspace';
import { useGithubSync } from '../../features/github-sync';
import './history.css';

type AcceptedTask = Task & { completed: NonNullable<Task['completed']> };

function HistoryEvidence({ task }: { task: AcceptedTask }) {
  const { snapshot, repoUrl } = useWorkspaceView();
  const accepted = task.completed;
  const sha = shortSha(accepted.merge);

  return (
    <div className="history-evidence" role="group" aria-label="Подтверждение из GitHub">
      {snapshot.demo ? (
        <>
          <StatusLabel tone="quiet" icon="pullRequest">
            Пробный PR #{accepted.pr}
          </StatusLabel>
          <span className="history-commit">
            <Icon name="commit" size={18} /> <code title={accepted.merge}>{sha}</code>
          </span>
          {accepted.release && (
            <StatusLabel tone="quiet" icon="package">
              Тестовая сборка {accepted.release.tag}
            </StatusLabel>
          )}
        </>
      ) : (
        <>
          <TextLink external href={repoUrl + '/pull/' + accepted.pr}>
            PR #{accepted.pr}
          </TextLink>
          <TextLink external href={repoUrl + '/commit/' + accepted.merge}>
            Коммит <code title={accepted.merge}>{sha}</code>
          </TextLink>
          {accepted.release && (
            <TextLink external href={repoUrl + '/releases/tag/' + encodeURIComponent(accepted.release.tag)}>
              Релиз {accepted.release.tag}
            </TextLink>
          )}
        </>
      )}
      {!accepted.release && <StatusLabel tone="good">В {snapshot.base}</StatusLabel>}
    </div>
  );
}

function HistoryEntry({ task }: { task: AcceptedTask }) {
  const { userName } = useWorkspaceView();
  const accepted = task.completed;

  return (
    <article className="history-entry">
      <header className="history-entry-head">
        <div className="history-entry-title">
          <div className="row-meta">
            <a href={`#task/${task.id}`}>{task.number}</a>
            <time dateTime={accepted.at}>{date(accepted.at)}</time>
          </div>
          <h2>{task.title}</h2>
          <p className="row-meta">Исполнитель: {userName(task.assignee)}</p>
        </div>
        <HistoryEvidence task={task} />
      </header>
      <details className="details history-entry-details">
        <DisclosureSummary>
          Отчёт и файлы<span className="sr-only"> — {task.title}</span>
        </DisclosureSummary>
        <div className="history-body">
          <Markdown source={accepted.report?.body || task.summary} />
          <dl className="spec-grid">
            <Fact label="Слияние выполнил">{userName(accepted.by)}</Fact>
            <Fact label="Проверенная версия PR">
              <code title={accepted.head}>{shortSha(accepted.head)}</code>
            </Fact>
          </dl>
          {accepted.report?.decisions && (
            <section>
              <h3>Ключевые решения</h3>
              <Markdown source={accepted.report.decisions} />
            </section>
          )}
          {accepted.report?.checks && (
            <section>
              <h3>Проверки из отчёта</h3>
              <Markdown source={accepted.report.checks} />
            </section>
          )}
          {accepted.files.length > 0 && (
            <section>
              <h3>Изменённые файлы</h3>
              <ul className="file-list">
                {accepted.files.map((file) => (
                  <li key={file}>
                    <Icon name="file" size={18} />
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </details>
    </article>
  );
}

export function HistoryPage() {
  const [search, setSearch] = useState('');
  const { snapshot, repoUrl, userName, canTech } = useWorkspaceView();
  const github = useGithubSync();
  const query = search.trim().toLocaleLowerCase('ru');
  const tasks = snapshot.tasks
    .filter((task): task is AcceptedTask => !!task.completed)
    .filter(
      ({ title, number, completed, assignee }) =>
        !query ||
        [
          title,
          number,
          userName(completed.by),
          userName(assignee),
          completed.release?.tag ?? '',
          String(completed.pr),
          completed.merge,
        ].some((value) => value.toLocaleLowerCase('ru').includes(query)),
    )
    .sort((a, b) => b.completed.at.localeCompare(a.completed.at));

  return (
    <>
      <PageTitle
        title="История игры"
        summary={
          snapshot.demo
            ? 'Тестовые записи о принятых задачах и слияниях.'
            : 'Задачи, слияние которых подтвердил GitHub. Полная история коммитов хранится в репозитории.'
        }
        action={
          canTech && (
            <Button icon="refresh" onClick={github.release}>
              Сверить релиз
            </Button>
          )
        }
      />
      <div className="history-search">
        <Search
          label="Поиск в истории"
          placeholder="Задача, исполнитель, релиз или коммит"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {!snapshot.demo && (
          <TextLink external href={repoUrl + '/commits/' + encodeURIComponent(snapshot.base)}>
            Коммиты ветки {snapshot.base}
          </TextLink>
        )}
      </div>
      <section className="timeline" aria-label="Принятые изменения">
        {tasks.length ? (
          tasks.map((task) => <HistoryEntry key={task.id} task={task} />)
        ) : (
          <Empty>
            {query
              ? 'По этому запросу ничего нет.'
              : 'Записи появятся после первого подтверждённого слияния.'}
          </Empty>
        )}
      </section>
    </>
  );
}
