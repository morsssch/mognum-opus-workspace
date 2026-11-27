import { useState, type ReactNode } from 'react';
import { inboxForMember } from '../../entities/proposal';
import { useWorkspaceView } from '../../entities/workspace';
import type { InboxNotificationKind, InboxUnseen } from '../../shared/api/contracts';
import { replaceRoute } from '../../shared/lib/router';
import { Empty, PageTitle, Search } from '../../shared/ui';
import { ProposalEntry } from '../../widgets/proposal-entry';

const sections = [
  ['all', 'Все', 'all'],
  ['results', 'Отчёты', 'result'],
  ['tasks', 'Задачи', 'task'],
  ['docs', 'Документация', 'document'],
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
  const { snapshot } = useWorkspaceView();
  const { pending, decisions } = inboxForMember(snapshot);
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
        <p className="small muted">Предложения агента видны только вам. Переданные на утверждение правки видят также проверяющие.</p>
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
