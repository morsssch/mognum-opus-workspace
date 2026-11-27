import { Report } from '../../entities/task';
import { useWorkspaceView } from '../../entities/workspace';
import type { Task, TaskComment } from '../../shared/api/contracts';
import { date, shortSha } from '../../shared/lib/format';
import { Button, DisclosureSummary, Markdown, Panel } from '../../shared/ui';
import { AttachmentList } from '../../shared/ui/AttachmentList';
import './review-materials.css';

function resultVersion(task: Task, result: TaskComment) {
  const version = result.resultVersion;
  if (!version) return '';
  if (version.attempt !== task.attempt) return 'Предыдущая попытка';
  if (!version.head) return 'До привязки PR';
  if (task.pr?.head !== version.head) return 'Предыдущий коммит ' + shortSha(version.head);
  return 'Коммит ' + shortSha(version.head);
}

function Result({ task, result }: { task: Task; result: TaskComment }) {
  const { userName } = useWorkspaceView();
  return (
    <div className="work-report-content">
      <p className="muted small">
        {[userName(result.by),date(result.at),resultVersion(task,result)].filter(Boolean).join(' · ')}
      </p>
      {result.body && <Markdown source={result.body} />}
      {result.mentions.length > 0 && (
        <p className="small muted">{result.mentions.map((id) => '@' + userName(id)).join(', ')}</p>
      )}
      <AttachmentList files={result.files} />
    </div>
  );
}

export function WorkReport({ task, onAdd, onOpenDraft, hasEditableReport }: {
  task: Task; onAdd: () => void; onOpenDraft?: () => void; hasEditableReport: boolean;
}) {
  const { snapshot, userName } = useWorkspaceView();
  const [result,...previous] = task.comments.filter((comment) => comment.result).reverse();
  const files = task.completed?.files ?? task.pr?.files ?? [];
  const head = task.completed?.head ?? task.pr?.head ?? null;
  const olderDrafts = snapshot.manualEntries.filter(entry => entry.type === 'result' &&
    entry.state === 'pending' && entry.taskId === task.id && entry.by === snapshot.user.id &&
    (task.archivedAt || task.assignee !== snapshot.user.id || entry.version?.attempt !== task.attempt || entry.version.head !== head));
  const canAdd = !task.archivedAt && snapshot.user.id === task.assignee;
  if (!task.assignee && !result && !olderDrafts.length) return null;

  return (
    <Panel aria-labelledby="task-work-report" className="work-report">
      <header className="task-section-heading">
        <h2 id="task-work-report">Отчёт о работе</h2>
        {canAdd && <Button variant="secondary" onClick={onAdd}>{hasEditableReport ? 'Редактировать отчёт' : 'Добавить отчёт'}</Button>}
      </header>
      {result ? <Result task={task} result={result} /> : <p className="small muted">{onOpenDraft ? 'Есть черновик отчёта.' : 'Отчёта пока нет.'}</p>}
      {canAdd && onOpenDraft && <Button onClick={onOpenDraft}>Просмотреть черновик отчёта</Button>}
      {olderDrafts.map(entry => entry.type === 'result' && (
        <details className="details" key={entry.id}>
          <DisclosureSummary>Черновик прежней версии · {date(entry.at)}</DisclosureSummary>
          <p className="small muted">Скопируйте нужный текст или вложения для нового отчёта.</p>
          {entry.body && <Markdown source={entry.body} />}
          <AttachmentList files={entry.attachments ?? []} />
        </details>
      ))}
      {files.length > 0 && (
        <details className="details report-files">
          <DisclosureSummary>Изменённые файлы в GitHub ({files.length})</DisclosureSummary>
          <ul>{files.map((file) => <li key={file}><code>{file}</code></li>)}</ul>
        </details>
      )}
      {(previous.length > 0 || task.reports.length > 0) && (
        <details className="details">
          <DisclosureSummary>Предыдущие отчёты ({previous.length + task.reports.length})</DisclosureSummary>
          <div className="item-list">
            {previous.map((item) => <Result key={item.id} task={task} result={item} />)}
            {[...task.reports].reverse().map((item) => <Report key={item.id} report={item} />)}
          </div>
        </details>
      )}
      {task.changes && (
        <section className="work-report-content">
          <h3>Что поправить</h3>
          <p className="muted small">{userName(task.changes.by)} · {date(task.changes.at)}</p>
          <Markdown source={task.changes.note} />
        </section>
      )}
    </Panel>
  );
}
