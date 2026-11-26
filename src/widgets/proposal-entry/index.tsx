import { InboxEntryTitle } from '../../shared/ui/InboxEntryTitle';
import { canDecideProposal, proposalStates } from '../../entities/proposal';
import { docPath } from '../../entities/document';
import { useWorkspaceView } from '../../entities/workspace';
import { useTaskWorkflow } from '../../features/task-workflow';
import { useInboxDecisions, useMarkInboxSeen } from '../../features/inbox-decisions';
import type { InboxItem } from '../../shared/api/contracts';
import { AttachmentList } from '../../shared/ui/AttachmentList';
import { priorityLabels } from '../../entities/task';
import { date } from '../../shared/lib/format';
import { Button, DisclosureSummary, Fact, Markdown, Notice, StatusLabel } from '../../shared/ui';
import './entry.css';

function changedLines(before: string, after: string) {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let endBefore = oldLines.length;
  let endAfter = newLines.length;
  while (endBefore > start && endAfter > start && oldLines[endBefore - 1] === newLines[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return {
    heading: oldLines.slice(0,start + 1).findLast((line) => /^#{1,6}\s/.test(line))?.replace(/^#+\s+/, ''),
    line: start + 1,
    before: oldLines.slice(start,endBefore).join('\n'),
    after: newLines.slice(start,endAfter).join('\n'),
  };
}

export function ProposalEntry({ item, unread }: { item: InboxItem; unread?: boolean }) {
  const { snapshot, userName } = useWorkspaceView();
  const decision = useInboxDecisions(item.type === 'document' ? item : null);
  const markSeen = useMarkInboxSeen();
  const { reviewProposal } = useTaskWorkflow();
  const allowed = canDecideProposal(item, snapshot.user);
  const [state, tone] = proposalStates[item.state];
  const kindLabel =
    item.type === 'document' ? 'Документация' : item.type === 'result' ? 'Отчёт о работе' : 'Задача';
  const previous =
    item.type === 'document'
      ? snapshot.docs
          .find((doc) => doc.id === item.documentId)
          ?.versions.find((version) => version.rev === item.baseRev)
      : undefined;
  const delta = previous ? changedLines(previous.body,item.body) : null;
  const suggestedMatch = item.type === 'task' ? item.possibleDuplicate : undefined;
  const duplicate = snapshot.tasks.find((task) => task.id === suggestedMatch?.taskId);
  const meta = (
    <span className="entry-meta">
      <span className="entry-kind">{kindLabel}</span>
      <span>{userName(item.by)}</span>
      <span>{item.type === 'document' && item.shared ? 'Автору и проверяющим' : 'Только вам'}</span>
      <time dateTime={item.at}>{date(item.at)}</time>
    </span>
  );
  if (item.type !== 'document' && item.state === 'pending' && allowed) {
    return (
      <article className="inbox-item entry-row">
        <div className="entry-main"><InboxEntryTitle unread={unread}>{item.title}</InboxEntryTitle>{meta}</div>
        <div className="entry-row-actions">
          <StatusLabel tone={tone}>{state}</StatusLabel>
          <Button variant="secondary" aria-label={'Открыть · ' + item.title} onClick={() => {
            markSeen(item.type, item.id);
            reviewProposal(item);
          }}>Открыть</Button>
        </div>
      </article>
    );
  }
  return (
    <details className="inbox-item" onToggle={(event) => {
      if (event.currentTarget.open) markSeen(item.state === 'pending' ? item.type : 'decision', item.id);
    }}>
      <DisclosureSummary>
        <span className="entry-main">
          <InboxEntryTitle unread={unread}>{item.title}</InboxEntryTitle>
          {meta}
        </span>
        <StatusLabel tone={tone}>{state}</StatusLabel>
      </DisclosureSummary>
      <div className="inbox-body">
        {duplicate ? (
          <Notice>
            Есть задача с таким названием.{' '}
            <a href={'#task/' + duplicate.id}>
              {duplicate.number} — {duplicate.title}
            </a>
          </Notice>
        ) : (
          snapshot.inbox.some((other) => other.id === suggestedMatch?.proposalId && other.state === 'pending') &&
            <Notice>Во входящих уже есть похожее предложение.</Notice>
        )}
        {previous && delta && item.type === 'document' && item.documentId ? (
          <section className="entry-document" aria-label="Изменения документа">
            <p>
              Документ <a href={docPath(item.documentId)}>{previous.title}</a>
              {(item.location || delta.heading) && <> · {item.location || delta.heading}</>}
              {(delta.before || delta.after) && <> · со строки {delta.line} версии {previous.rev}</>}
            </p>
            {item.title !== previous.title && <p>Название изменится на «{item.title}».</p>}
            {(delta.before || delta.after) && (
              <div className="proposal-diff">
                <section><h3>Было</h3><pre>{delta.before || 'Новый фрагмент'}</pre></section>
                <section><h3>Стало</h3><pre>{delta.after || 'Фрагмент удалён'}</pre></section>
              </div>
            )}
            <details className="details">
              <DisclosureSummary>Посмотреть полный текст</DisclosureSummary>
              <Markdown source={item.body} />
            </details>
          </section>
        ) : (
          <Markdown source={item.body} />
        )}
        {item.type === 'task' && item.criteria && (
          <section className="entry-section">
            <h3>Критерии готовности</h3>
            <Markdown source={item.criteria} />
          </section>
        )}
        {item.type === 'task' &&
          item.taskFields &&
          !!(
            item.taskFields.tag ||
            item.taskFields.due ||
            item.taskFields.assignee ||
            item.taskFields.reviewer ||
            item.taskFields.priority !== 'normal' ||
            item.taskFields.risk === 'technical' ||
            item.taskFields.links.length
          ) && (
            <dl className="spec-grid">
              <Fact label="Категория">{item.taskFields.tag || 'Не указана'}</Fact>
              <Fact label="Срок">{item.taskFields.due || 'Не указан'}</Fact>
              <Fact label="Приоритет">{priorityLabels[item.taskFields.priority] ?? priorityLabels.normal}</Fact>
              <Fact label="Исполнитель">{userName(item.taskFields.assignee)}</Fact>
              <Fact label="Проверяющий">{userName(item.taskFields.reviewer)}</Fact>
              {item.taskFields.risk === 'technical' && <Fact label="Проверка">У техответственного</Fact>}
              {item.taskFields.delegated && <Fact label="Поручение">Агенту исполнителя</Fact>}
              <Fact label="Внешние ссылки">
                {item.taskFields.links.map((link) => link.label || link.url).join(', ') || 'Нет'}
              </Fact>
            </dl>
          )}
        {item.type !== 'document' && !!item.attachments?.length && (
          <section className="entry-section">
            <h3>Вложения</h3>
            <AttachmentList files={item.attachments} />
          </section>
        )}
        {item.type === 'document' && item.reason && (
          <section className="entry-section">
            <h3>Причина правки</h3>
            <p className="prose">{item.reason}</p>
          </section>
        )}
        {item.type === 'result' && item.mentions.length > 0 && (
          <p className="small muted">{item.mentions.map((id) => '@' + userName(id)).join(', ')}</p>
        )}
        <div className="group entry-links">
          {!!item.taskId && <a href={'#task/' + item.taskId}>Связанная задача</a>}
          {item.type === 'task' && item.createdTask && (
            <a href={'#task/' + item.createdTask}>Открыть созданную задачу</a>
          )}
          {item.type === 'document' && item.publishedDoc && (
            <a href={docPath(item.publishedDoc)}>Открыть документ</a>
          )}
        </div>
        {item.decision && <p className="prose">{item.decision}</p>}
        {(allowed || item.by === snapshot.user.id) && item.state === 'pending' && (
          <div className="actions entry-actions">
            {allowed && item.type === 'document' && (
              <>
                <Button variant="primary" onClick={decision.accept}>Утвердить и опубликовать</Button>
                <Button variant="danger" onClick={decision.reject}>Отклонить</Button>
              </>
            )}
            {item.type === 'document' && !item.shared && !allowed && (
              <Button variant="secondary" onClick={decision.share}>Передать на утверждение</Button>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
