import { useDialog } from '../../shared/ui/Feedback';
import { useWorkspaceAction } from '../../entities/workspace';
import { changeTask } from '../../entities/task';
import { useEffect, useState, type ReactNode } from 'react';
import type { Task } from '../../shared/api/contracts';
import {
  DisclosureSummary,
  ActionLink,
  Area,
  StatusLabel,
  Button,
  Empty,
  ExternalLink,
  Fact,
  Icon,
  Markdown,
  Notice,
  PageTitle,
  Panel,
  Tick,
} from '../../shared/ui/index';
import { date, dueDate, shortSha } from '../../shared/lib/format';
import { useWorkspaceView } from '../../entities/workspace/index';
import {
  Avatar,
  PRLink,
  priorityLabels,
  TaskStatus,
  canEditTaskDescription,
  canLeadApproveTask,
  canReviewTask,
  leadDecision,
} from '../../entities/task/index';
import { AttachmentList } from '../../shared/ui/AttachmentList';
import { errorMessage } from '../../shared/lib/format';
import { WorkReport, useTaskWorkflow } from '../../features/task-workflow/index';
import { GithubRefresh, useGithubSync } from '../../features/github-sync/index';

interface TaskWorkflowProps {
  task: Task;
  me: boolean;
  eligible: boolean;
  actions: ReturnType<typeof useTaskWorkflow>;
  github: ReturnType<typeof useGithubSync>;
}

function NextStep({ task, me, eligible, actions, github }: TaskWorkflowProps) {
  const { snapshot, repoUrl, userName, canRelease } = useWorkspaceView();
  const p = task.pr;
  const decision = leadDecision(task, snapshot.user);
  const sync = <GithubRefresh github={github} label="Обновить статус PR" variant="secondary" />;
  const openPr = (variant: 'primary' | 'secondary' = 'secondary') =>
    p &&
    !snapshot.demo && (
      <ActionLink
        variant={variant}
        icon="external"
        href={repoUrl + '/pull/' + p.number}
        target="_blank"
        rel="noopener noreferrer"
      >
        Открыть PR
      </ActionLink>
    );
  const go = (message: string, action: () => void, primary = true) => (
    <Button variant={primary ? 'primary' : 'secondary'} onClick={action}>
      {message}
    </Button>
  );
  let next: [string, string, ReactNode?] | undefined;
  if (task.completed) return null;
  if (task.status === 'incident')
    next = ['Слияние требует разбора', 'Попросите технического администратора проверить слияние.', openPr()];
  else if (!task.assignee)
    next = [
      'Возьмите задачу',
      'После назначения появится промпт для агента.',
      <Button variant="primary" busy={actions.pending === 'claim'} onClick={actions.claim}>
        Взять задачу
      </Button>,
    ];
  else if (task.status === 'stale')
    next = [
      'Обновите статус из GitHub',
      'Последняя проверка могла устареть. Обновите её перед ревью или слиянием.',
      sync,
    ];
  else if (['approved', 'behind'].includes(task.status) && task.approval?.source === 'release' &&
    task.approval.head === p?.head && task.approval.base === p.baseHead)
    next = [
      'Выпуск подтверждён',
      'Слияние выполнит помощник. Дождитесь результата.',
      canRelease ? <ActionLink href="#release" icon="package">Ход выпуска</ActionLink> : openPr(),
    ];
  else if (task.status === 'approved' && decision) {
    next = [
      decision.mine ? 'Выполните Merge в GitHub' : 'Ожидается слияние в GitHub',
      decision.mine
        ? `Откройте PR из аккаунта @${decision.github}. Перед слиянием убедитесь, что коммиты PR и целевой ветки не изменились.`
        : `Слияние выполняет ${userName(decision.by)} из аккаунта @${decision.github}.`,
      <>
        {openPr(decision.mine ? 'primary' : 'secondary')}
        {eligible && go('Просмотреть ревью', actions.review, false)}
      </>,
    ];
  }
  else if (task.status === 'approved')
    next = [
      'Можно сливать',
      'Ревью записано для актуальной версии. После слияния в GitHub карточка обновится автоматически.',
      <>
        {openPr('primary')}
        {eligible && go('Просмотреть ревью', actions.review, false)}
      </>,
    ];
  else if (task.status === 'behind')
    next = [
      'Обновите рабочую ветку',
      'Попросите агента сохранить правки, обновить ветку и повторить проверки.',
      me && go('Скопировать просьбу агенту', actions.copyUpdate),
    ];
  else if (task.status === 'closed')
    next = [
      'PR уже закрыт',
      'Переоткройте PR в GitHub или начните новую попытку. История задачи сохранится.',
      me ? go('Начать с новым PR', actions.replace) : openPr(),
    ];
  else if (task.status === 'changes') {
    next = p?.checks === 'failed'
      ? [
          'Проверки GitHub не прошли',
          'Откройте PR и передайте агенту название упавшей проверки. После исправления обновите статус.',
          openPr('primary'),
        ]
      : ['Нужна доработка', 'Передайте агенту замечания и продолжайте в той же ветке.', openPr()];
  }
  else if (canLeadApproveTask(task, snapshot))
    next = [
      'Ожидается техническое ревью',
      'Вы можете дождаться технического администратора или лично проверить и принять эту версию PR.',
      <>
        {go('Принять под ответственность', actions.leadApprove)}
        {openPr()}
      </>,
    ];
  else if (task.status === 'review' && eligible)
    next = [
      'Запишите результат ревью',
      'Проверьте критерии и одобрите работу или попросите доработать.',
      <>
        {go('Просмотреть ревью', actions.review)}
        {openPr()}
      </>,
    ];
  else if (task.status === 'review')
    next = [
      task.route === 'technical' ? 'Ожидается техническое ревью' : 'Ожидается ревью',
      'Карточка обновится после решения в пространстве или подтверждённого слияния в GitHub.',
      openPr(),
    ];
  else if (me) {
    if (p?.draft)
      next = [
        'Отметьте PR готовым к проверке',
        'Снимите отметку черновика в GitHub. Дальше карточка обновится по результатам проверок.',
        openPr('primary'),
      ];
    else if (task.status === 'checks')
      next = [
        p?.checks === 'disabled' ? 'Дождитесь статуса слияния' : 'Дождитесь проверок GitHub',
        'Карточка обновится автоматически после сверки с GitHub.',
        sync,
      ];
    else
      next = [
        'Начните работу с агентом',
        'Вставьте промпт в новый чат. Попросите агента объяснить план и помочь проверить изменения.',
        <>
          <Button variant="primary" icon="copy" onClick={actions.copyPrompt}>
            Скопировать промпт
          </Button>
          <GithubRefresh github={github} label="Найти PR" />
        </>,
      ];
  }
  return (
    next && (
      <section className="next-step" aria-label="Следующий шаг">
        <div>
          <p className="section-label">Следующий шаг</p>
          <h2>{next[0]}</h2>
          <p>{next[1]}</p>
        </div>
        {next[2] && <div className="actions">{next[2]}</div>}
      </section>
    )
  );
}

function GitStatus({
  task,
  me,
  eligible,
  github,
  actions,
}: TaskWorkflowProps) {
  const { snapshot, userName } = useWorkspaceView();
  const p = task.pr;
  const decision = leadDecision(task, snapshot.user);
  const approval = task.completed ? task.completed.approval : task.approval;
  const release = approval?.source === 'release' &&
    (task.completed || (approval.head === p?.head && approval.base === p.baseHead)) ? approval : null;
  const showSync = p
    ? task.status !== 'stale' && !(task.status === 'checks' && me && task.handoff)
    : task.assignee && !me;
  return (
    <Panel className="task-git">
      <header className="section-heading">
        <h2>Статус в GitHub</h2>
        {showSync && <GithubRefresh github={github} label={p ? 'Обновить статус PR' : 'Найти PR'} />}
      </header>
      {p ? (
        <p>
          <PRLink number={p.number} />
          {p.checks !== 'disabled' && (
            <> — {{ passed: 'Проверки прошли', pending: 'Проверки ещё идут', failed: 'Проверки не прошли' }[p.checks]}</>
          )}
        </p>
      ) : (
        <p className="muted">Запрос на слияние ещё не привязан.</p>
      )}
      <div className="actions">
        {eligible && !['review', 'approved', 'stale', 'behind'].includes(task.status) && (
          <Button variant="quiet" onClick={actions.review}>
            Запросить доработку
          </Button>
        )}
      </div>
      {task.completed?.approval?.source === 'github' && (
        <p className="small muted">Ревью пройдено в GitHub · {userName(task.completed.approval.by)}</p>
      )}
      {release && (
        <section className="info">
          <h3>Принято в составе выпуска</h3>
          <p>{userName(release.by)} · {date(release.at)}</p>
          <p className="prose">{release.note}</p>
          {release.ciRun && <ExternalLink href={release.ciRun}>Проверки GitHub</ExternalLink>}
        </section>
      )}
      {decision && (
        <section className="info">
          <h3>Принято под личную ответственность</h3>
          <p>{userName(decision.by)} · {date(decision.at)}</p>
          <p className="prose">{decision.note}</p>
        </section>
      )}
      {task.assignee && (
        <details className="details tech-details">
          <DisclosureSummary>Технические подробности</DisclosureSummary>
          <dl className="spec-grid">
            <Fact label="Рабочая ветка">
              <code>{task.branch}</code>
            </Fact>
            <Fact label="Целевая ветка">
              <code>{snapshot.base}</code>
            </Fact>
            {p && (
              <>
                <Fact label="Коммит PR">
                  {snapshot.demo ? <code title={p.head}>{shortSha(p.head)}</code> : (
                    <ExternalLink href={`https://github.com/${snapshot.repo}/commit/${p.head}`}>
                      {shortSha(p.head)}
                    </ExternalLink>
                  )}
                </Fact>
                <Fact label="Последняя сверка">{date(p.checkedAt)}</Fact>
              </>
            )}
          </dl>
          {task.assignee && !task.archivedAt && !task.completed && !p?.merged && (
            <Button variant="quiet" onClick={github.manual}>Исправить привязку PR</Button>
          )}
          {eligible && (
            <Button variant="quiet" icon="copy" onClick={actions.copyReview}>Скопировать промпт для проверки</Button>
          )}
          {task.route === 'technical' && !decision && !release && (
            <p className="small muted">Техническое ревью проводит владелец, технический администратор или руководитель под личную ответственность.</p>
          )}
          {p?.manual && <p className="small muted">Ручная привязка{p.manual.reason && <> · {p.manual.reason}</>}</p>}
          {task.handoff && (
            <p className="small muted">
              Результат проверил {userName(task.handoff.by)} — {date(task.handoff.at)}
            </p>
          )}
          {task.approval?.head === p?.head && task.approval &&
            task.approval.source !== 'lead' && task.approval.source !== 'release' && (
            <>
              <p className="small muted">
                Ревью записал {userName(task.approval.by)} — {date(task.approval.at)}
              </p>
              {task.approval.note && <p className="prose">{task.approval.note}</p>}
            </>
          )}
        </details>
      )}
    </Panel>
  );
}

function Discussion({ task, onSend }: { task: Task; onSend: TaskWorkflowProps['actions']['comment'] }) {
  const { snapshot, userName } = useWorkspaceView();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const comments = task.comments.filter((comment) => !comment.result);
  const people = snapshot.people.filter(person => person.active && person.id !== snapshot.user.id);

  return (
    <Panel className="task-discussion">
      <h2>Обсуждение</h2>
      {comments.length > 0 && <div className="forum">
        {comments.map((comment) => {
          const own = comment.by === snapshot.user.id;
          return (
            <article className="forum-post" id={'comment-' + comment.id} key={comment.id} data-own={own || undefined}>
              <header className="forum-head">
                <Avatar name={userName(comment.by)} />
                <div className="forum-meta">
                  <strong>{own ? 'Вы' : userName(comment.by)}</strong>
                  <time dateTime={comment.at}>{date(comment.at)}</time>
                </div>
              </header>
              <div className="forum-body">
                <Markdown source={comment.body} />
                {comment.mentions.length > 0 && (
                  <p className="small muted">{comment.mentions.map((id) => '@' + userName(id)).join(', ')}</p>
                )}
                {comment.links.map((link, i) => <ExternalLink key={i} href={link.url}>{link.label}</ExternalLink>)}
                <AttachmentList files={comment.files} />
              </div>
            </article>
          );
        })}
      </div>}
      <form className="comment-composer" onSubmit={async (event) => {
        event.preventDefault();
        if (!body.trim() || busy) return;
        const form = event.currentTarget;
        const mentions = new FormData(form).getAll('mentions').filter((value): value is string => typeof value === 'string');
        setBusy(true);
        setError('');
        try {
          await onSend(body, mentions);
          form.reset();
          form.querySelector('details')?.removeAttribute('open');
          setBody('');
        } catch (problem) {
          setError(errorMessage(problem));
        } finally {
          setBusy(false);
        }
      }}>
        <Area label="Комментарий" placeholder="Написать комментарий…" rows={2}
          value={body} onChange={(event) => setBody(event.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="comment-composer-actions">
          {!!people.length && (
            <details className="details comment-mentions">
              <DisclosureSummary>Упомянуть участников</DisclosureSummary>
              <div>{people.map(person => <Tick key={person.id} name="mentions" value={person.id}>{person.name}</Tick>)}</div>
            </details>
          )}
          <Button type="submit" variant="secondary" busy={busy} disabled={!body.trim()}>Отправить</Button>
        </div>
      </form>
    </Panel>
  );
}

function TaskContents({ task, actions, github, me, eligible }: TaskWorkflowProps) {
  const { snapshot, userName, canLead } = useWorkspaceView();
  const canAttach = (task.attachments?.length ?? 0) < 10 && !task.archivedAt && !task.completed && !task.pr?.merged &&
    (canLead || me || (!task.assignee && task.author === snapshot.user.id && !task.pr));
  return (
    <div className="layout task-layout">
      <div className="stack">
        <Panel className="task-brief">
          {task.summary && <section><h2>Описание</h2><Markdown source={task.summary} /></section>}
          <section><h2>Критерии готовности</h2><Markdown source={task.criteria} /></section>
          {(canAttach || !!task.attachments?.length) && (
            <section>
              <header className="task-section-heading">
                <h2>Вложения</h2>
                {canAttach && <Button variant="secondary" icon="upload" onClick={actions.addAttachments}>Прикрепить файлы</Button>}
              </header>
              {task.attachments?.length
                ? <AttachmentList files={task.attachments} />
                : <p className="small muted">Вложений пока нет.</p>}
            </section>
          )}
        </Panel>
        <WorkReport task={task} onAdd={actions.addResult} hasEditableReport={actions.hasEditableReport}
          onOpenDraft={actions.openReportDraft} />
        <Discussion task={task} onSend={actions.comment} />
      </div>
      <div className="stack">
        <Panel>
          <h2>Участники и срок</h2>
          <dl className="spec-grid">
            <Fact label="Исполнитель">{userName(task.assignee)}</Fact>
            <Fact label="Проверяющий">{userName(task.reviewer)}</Fact>
            <Fact label="Срок">{dueDate(task.due) || '—'}</Fact>
            <Fact label="Приоритет">{priorityLabels[task.priority] ?? priorityLabels.normal}</Fact>
            <Fact label="Категория">{task.tag || '—'}</Fact>
            {task.delegated && <Fact label="Поручение">{userName(task.assignee)} передал задачу агенту</Fact>}
          </dl>
        </Panel>
        {task.assignee && <GitStatus task={task} me={me} eligible={eligible} github={github} actions={actions} />}
        <details className="panel details">
          <DisclosureSummary>Журнал задачи</DisclosureSummary>
          <div className="item-list">
            {task.history.length ? (
              [...task.history].reverse().map((h, i) => (
                <div key={i}>
                  <p>{h.text}</p>
                  <small>
                    {userName(h.by)} — {date(h.at)}
                  </small>
                </div>
              ))
            ) : (
              <Empty>Действий пока нет.</Empty>
            )}
          </div>
        </details>
      </div>
    </div>
  );
}
function ArchiveAction({ task }: { task: Task }) {
  const { show } = useDialog();
  const run = useWorkspaceAction();
  const archived = !!task.archivedAt;
  return (
    <Button
      variant="quiet"
      onClick={() =>
        show({
          title: archived ? 'Восстановить задачу' : 'Архивировать задачу',
          children: (
            <p>
              {archived
                ? 'Задача снова появится на доске с прежним статусом.'
                : 'Задача исчезнет с доски. Карточка и история сохранятся в архиве.'}
            </p>
          ),
          submitLabel: archived ? 'Восстановить' : 'Архивировать',
          onSubmit: () =>
            run(
              () => changeTask(task, archived ? 'restore' : 'archive'),
              archived ? 'Задача восстановлена.' : 'Задача в архиве.',
            ),
        })
      }
    >
      {archived ? 'Восстановить' : 'Архивировать'}
    </Button>
  );
}

function TaskDetail({ task, from }: { task: Task; from?: string }) {
  const { snapshot, userName, canLead } = useWorkspaceView();
  const actions = useTaskWorkflow(task),
    github = useGithubSync(task);
  const p = task.pr,
    me = task.assignee === snapshot.user.id;
  const eligible =
    !task.archivedAt &&
    !!p &&
    !!task.reviewRef &&
    !task.syncError &&
    !p.merged &&
    !p.draft &&
    p.state === 'open' &&
    canReviewTask(task, snapshot.user);
  const canEdit =
    !task.archivedAt && !task.completed && !p?.merged && canEditTaskDescription(task, snapshot.user);
  const canArchive = canLead || me || (!task.assignee && task.author === snapshot.user.id);
  const stage = !task.assignee
    ? 0
    : task.completed || task.status === 'approved'
      ? 3
      : ['review', 'incident', 'checks'].includes(task.status)
        ? 2
        : 1;
  const back = from ?? (task.archivedAt ? '#board/archive' : '#board');
  const backLabel = back.split('?')[0] === '#board/archive'
    ? 'Архив задач'
    : back === '#board' ? 'Все задачи' : 'К подборке задач';
  return (
    <>
      <a className="back" href={back}>
        <Icon name="back" size={16} /> {backLabel}
      </a>
      <PageTitle
        title={task.title}
        summary={`${task.number} — поставил ${userName(task.author)}`}
        action={
          <div className="task-title-actions">
            {task.archivedAt ? <StatusLabel>В архиве</StatusLabel> : <TaskStatus task={task} />}
            {canArchive && <ArchiveAction task={task} />}
            {canEdit && (
              <Button variant="secondary" icon="edit" onClick={actions.edit}>
                Изменить задачу
              </Button>
            )}
          </div>
        }
      />
      <ol className="task-steps" aria-label="Этапы задачи">
        {['Назначение', 'Работа', 'Проверка и ревью', 'Слияние'].map((label, index) => (
          <li
            key={label}
            className={index < stage || task.completed ? 'finished' : index === stage ? 'current' : ''}
            aria-current={index === stage ? 'step' : undefined}
          >
            <span aria-hidden="true" />
            {label}
          </li>
        ))}
      </ol>
      {!task.archivedAt && (
        <NextStep task={task} me={me} eligible={eligible} github={github} actions={actions} />
      )}
      {me && !task.archivedAt && !task.completed && !p?.merged && (
        <div className="task-controls">
          <Button variant="quiet" onClick={actions.release}>
            Вернуть на доску
          </Button>
        </div>
      )}
      {task.syncError && task.status !== 'stale' && <Notice>{task.syncError}</Notice>}
      <TaskContents task={task} actions={actions} github={github} me={me} eligible={eligible} />
    </>
  );
}
export function TaskPage({ id, query }: { id?: string; query?: string }) {
  const params = new URLSearchParams(query);
  const origin = params.get('from');
  const comment = params.get('comment');
  useEffect(() => {
    if (comment) document.getElementById('comment-' + comment)?.scrollIntoView({ block:'center' });
  }, [id, comment]);
  const from = origin && /^#board(?:\/(?:archive|free|mine|backlog|active|review|done))?(?:\?[^#]*)?$/.test(origin)
    ? origin
    : undefined;
  const { snapshot } = useWorkspaceView();
  const task = snapshot.tasks.find((t) => t.id === Number(id));
  return task ? (
    <TaskDetail key={task.id} task={task} from={from} />
  ) : (
    <p>
      Задача не найдена. <a href={from ?? "#board"}>Вернуться к задачам</a>
    </p>
  );
}
