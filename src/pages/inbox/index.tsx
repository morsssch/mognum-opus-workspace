import { useState, type ReactNode } from 'react';
import { inboxForMember } from '../../entities/proposal';
import { hasInboxReview } from '../../entities/task';
import { useWorkspaceView } from '../../entities/workspace';
import { useMarkInboxSeen } from '../../features/inbox-decisions';
import type { InboxNotificationKind, InboxUnseen } from '../../shared/api/contracts';
import { replaceRoute } from '../../shared/lib/router';
import { date } from '../../shared/lib/format';
import { InboxEntryTitle } from '../../shared/ui/InboxEntryTitle';
import { ActionLink, Empty, PageTitle, Search } from '../../shared/ui';
import { ProposalEntry } from '../../widgets/proposal-entry';
import { ReviewEntry } from '../../widgets/review-entry';

const sections = [
  ['all', 'Все', 'all'],
  ['reviews', 'Ревью', 'review'],
  ['results', 'Отчёты', 'result'],
  ['tasks', 'Задачи', 'task'],
  ['docs', 'Документация', 'document'],
  ['mentions', 'Упоминания', 'mention'],
  ['decided', 'Решения', 'decision'],
] as const satisfies readonly (readonly [string, string, Exclude<keyof InboxUnseen, 'refs'>])[];

interface InboxRow {
  key: string;
  at: string;
  kind: InboxNotificationKind;
  content: ReactNode;
}

export function InboxPage({ id }: { id?: string }) {
  const view = sections.find(section => section[0] === id) ?? sections[0];
  const [search, setSearch] = useState('');
  const { snapshot, userName } = useWorkspaceView();
  const { pending, decisions } = inboxForMember(snapshot);
  const markSeen = useMarkInboxSeen();
  const query = search.trim().toLocaleLowerCase('ru');
  const matches = (...text: string[]) => text.some(value => value.toLocaleLowerCase('ru').includes(query));
  const rows: InboxRow[] = [];
  const unread = new Set(snapshot.unseen.refs.map(item => item.kind + ':' + item.id));
  for (const item of [...pending, ...decisions]) {
    if (matches(item.title, item.body)) {
      rows.push({
        key:'proposal-' + item.id,
        at:item.resolvedAt ?? item.at,
        kind:item.state === 'pending' ? item.type : 'decision',
        content:<ProposalEntry item={item} unread={unread.has((item.state === 'pending' ? item.type : 'decision') + ':' + item.id)} />,
      });
    }
  }
  for (const task of snapshot.tasks) {
    if (hasInboxReview(task, snapshot.user) && matches(task.title, task.number)) {
      rows.push({
        key:'review-' + task.id,
        at:task.completed?.at ?? task.approval?.at ?? task.changes?.at ?? task.handoff?.at ?? task.pr?.checkedAt ?? task.created,
        kind:'review',
        content:<ReviewEntry task={task} unread={unread.has('review:' + task.id)} />,
      });
    }
    for (const comment of task.comments) {
      if (comment.by !== snapshot.user.id && comment.mentions.includes(snapshot.user.id) && matches(task.title, comment.body)) {
        rows.push({
          key:'mention-' + comment.id,
          at:comment.at,
          kind:'mention',
          content:(
            <article className="inbox-item entry-row">
              <div className="entry-main">
                <InboxEntryTitle unread={unread.has('mention:' + comment.id)}>{task.title}</InboxEntryTitle>
                <div className="entry-meta">
                  <span className="entry-kind">Упоминание</span>
                  <span>{userName(comment.by)}</span>
                  <time dateTime={comment.at}>{date(comment.at)}</time>
                </div>
                <p>{comment.body.slice(0, 240)}</p>
              </div>
              <ActionLink variant="secondary" href={'#task/' + task.id + '?comment=' + comment.id}
                onClick={() => markSeen('mention', comment.id)}>Открыть</ActionLink>
            </article>
          ),
        });
      }
    }
  }
  const visible = rows.filter(row => view[2] === 'all' || row.kind === view[2])
    .sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      <PageTitle title="Входящие" />
      <div className="inbox-tools">
        <nav className="inbox-tabs" aria-label="Раздел входящих">
          {sections.map(([key, label, kind]) => {
            const count = snapshot.unseen[kind];
            return (
              <button key={key} type="button" className="inbox-tab" aria-current={view[0] === key ? 'page' : undefined}
                onClick={() => replaceRoute(key === 'all' ? '#inbox' : '#inbox/' + key)}>
                <span>{label}</span>
                {count > 0 && (
                  <span className="unseen-badge">
                    <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
                    <span className="sr-only">Не просмотрено: {count}</span>
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <p className="small muted">Ревью видны всей команде. Черновики видны только вам. Переданные на утверждение правки видят также проверяющие.</p>
        <Search label="Поиск во входящих" placeholder="Найти во входящих" value={search}
          onChange={(event) => setSearch(event.target.value)} />
      </div>
      <div className="inbox-list">
        {visible.length ? visible.map(row => <div key={row.key}>{row.content}</div>)
          : <Empty>{query ? 'По этому запросу записей нет.' : 'Здесь пока ничего нет.'}</Empty>}
      </div>
    </>
  );
}
