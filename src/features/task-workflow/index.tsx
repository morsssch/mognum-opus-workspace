import { useId, useRef, useState, type ReactNode } from 'react';
import type { InboxItem, Task, TaskAction } from '../../shared/api/contracts';
import { api, HttpError } from '../../shared/api/client';
import { developmentPrompt, reviewPrompt } from '../../shared/lib/task-prompts.mjs';
import { navigate } from '../../shared/lib/router';
import { errorMessage, requestId } from '../../shared/lib/format';
import { Area, Button, DisclosureSummary, ExternalLink, Icon, Markdown, Notice, Tick } from '../../shared/ui/index';
import { useCopy, useDialog, useNotice, type DialogSubmit, type FormValues } from '../../shared/ui/Feedback';
import { changeTask, canEditTaskDescription, canLeadApproveTask, TaskStatus } from '../../entities/task';
import { AttachmentList } from '../../shared/ui/AttachmentList';
import { TaskForm } from './TaskForm';
export { WorkReport } from './WorkReport';
import { useWorkspaceAction, useWorkspaceView } from '../../entities/workspace/index';

interface AttachmentPayload {
  name: string;
  data: string;
}

function attachment(file: File): Promise<AttachmentPayload> {
  if (file.size > 5_000_000) throw new Error('Размер файла превышает 5 МБ.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(',')[1] ?? '' });
    reader.readAsDataURL(file);
  });
}
async function selectedFiles(formData: FormData) {
  const files = formData.getAll('files').filter((file): file is File => file instanceof File && !!file.name);
  if (files.length > 10) throw new Error('Допустимо до десяти вложений за один раз.');
  return Promise.all(files.map(attachment));
}

function FileField({ limit = 10 }: { limit?: number }) {
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();

  function sync(next: File[]) {
    const transfer = new DataTransfer();
    for (const file of next) transfer.items.add(file);
    if (input.current) input.current.files = transfer.files;
    setFiles(next);
  }
  function add(incoming: FileList) {
    const next = [...files, ...incoming];
    const message = next.length > limit ? `Осталось мест: ${Math.max(0, limit - files.length)}.`
      : next.some(file => !file.size || file.size > 5_000_000) ? 'Выберите непустые файлы размером до 5 МБ.'
      : next.reduce((total, file) => total + file.size, 0) > 20_000_000 ? 'Общий размер загрузки превышает 20 МБ.' : '';
    setError(message);
    sync(message ? files : next);
  }

  return (
    <div className="field file-field">
      <label className="field task-file-drop" data-dragging={dragging}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (event.dataTransfer.files.length) add(event.dataTransfer.files);
        }}>
        <span className="field-label">Вложения</span>
        <input ref={input} type="file" name="files" multiple aria-describedby={hintId}
          onChange={(event) => {
            if (event.currentTarget.files?.length) add(event.currentTarget.files);
          }} />
        <small id={hintId} className="field-hint">Выберите или перетащите файлы. До {limit} файлов по 5 МБ, до 20 МБ за загрузку.</small>
      </label>
      {!!files.length && (
        <ul className="pending-attachments" aria-label="Выбранные вложения">
          {files.map((file, index) => (
            <li key={index}>
              <Icon name="file" />
              <span>{file.name}</span>
              <Button icon="close" iconOnly variant="quiet" aria-label={'Убрать ' + file.name} onClick={() => {
                sync(files.filter((_, position) => index !== position));
                setError('');
                input.current?.focus();
              }} />
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
function taskFormValues(data: FormValues, canManage: boolean) {
  return {
    title: data.title,
    summary: data.summary,
    criteria: data.criteria,
    ...(canManage && {
      assignee: data.assignee,
      reviewer: data.reviewer,
      due: data.due,
      priority: data.priority,
      tag: data.tag,
    }),
  };
}

export function useTaskWorkflow(task?: Task, boardHref?: string) {
  const { snapshot, canLead, userName } = useWorkspaceView(),
    { show, close } = useDialog(),
    run = useWorkspaceAction(),
    notify = useNotice(),
    copy = useCopy();
  const [pending, setPending] = useState('');
  const people: [string, string][] = [
    ['', 'Не назначен'],
    ...snapshot.people
      .filter((person) => person.active)
      .map((person): [string, string] => [person.id, person.name]),
  ];
  const direct = async (key: string, action: () => Promise<unknown>, message: string) => {
    setPending(key);
    try {
      await run(action, message);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setPending('');
    }
  };
  const currentTask = () => {
    if (!task) throw new Error('Откройте карточку задачи.');
    return task;
  };
  const change = (key: TaskAction, data?: Record<string, unknown>, message?: string | null) =>
    run(() => changeTask(currentTask(), key, data), message);
  const form = (
    title: string,
    children: ReactNode,
    onSubmit: DialogSubmit,
    submitLabel: string,
    wide = false,
  ) => show({ title, children, onSubmit, submitLabel, wide });
  function edit(item?: Task) {
    const canManage = !item || canLead;
    if (item && !canEditTaskDescription(item, snapshot.user)) return;
    const title = item ? 'Изменить задачу' : 'Новая задача';
    let lastAttempt: { data: string; id: string } | undefined;

    form(
      title,
      <>
        <TaskForm task={item} canManage={canManage} people={people} />
        {!item && <FileField />}
      </>,
      async (data, formData) => {
        const body = taskFormValues(data, canManage);
        const files = item ? undefined : await selectedFiles(formData);
        const result = await run(() => {
          if (item) return changeTask(item, 'edit', body);
          const data = JSON.stringify({ ...body,files });
          if (lastAttempt?.data !== data) lastAttempt = { data, id: requestId() };
          return api('/tasks', { ...body, files, requestId: lastAttempt.id });
        });
        if (!item) {
          const query = boardHref ? '?' + new URLSearchParams({ from: boardHref }) : '';
          navigate('task/' + result.id + query);
        }
      },
      item ? 'Сохранить' : 'Создать задачу',
      true,
    );
  }
  const copyReview = () => {
    if (task?.pr) return copy(reviewPrompt(task.number, snapshot.origin));
  };
  const reportHead = task?.completed?.head ?? task?.pr?.head ?? null;
  const draft = task && [...snapshot.inbox,...snapshot.manualEntries].filter(item => item.type === 'result').find(item => item.state === 'pending' &&
    item.by === snapshot.user.id && item.taskId === task.id &&
    item.version?.attempt === task.attempt && item.version.head === reportHead);
  const published = task?.comments.findLast(comment => comment.result && comment.by === snapshot.user.id &&
    comment.resultVersion?.attempt === task.attempt && comment.resultVersion.head === reportHead);
  const editable = draft ?? published;
  function addResult() {
    const existing = (draft ? draft.attachments : published?.files) ?? [];
    form(
      editable ? 'Редактировать отчёт' : 'Добавить отчёт о работе',
      <>
        <Area name="body" label="Как посмотреть результат" defaultValue={editable?.body} required={false} />
        <p className="small muted">Добавьте описание или вложение.</p>
        {published && <p className="small muted">Команда увидит изменения после публикации отчёта.</p>}
        {!!existing.length && (
          <fieldset className="report-kept-files">
            <legend>Сохранить вложения</legend>
            {existing.map(file => <Tick key={file.id} name="keepFiles" value={file.id} defaultChecked>{file.name}</Tick>)}
          </fieldset>
        )}
        <FileField />
        <details className="details report-mentions">
          <DisclosureSummary>Упомянуть участников</DisclosureSummary>
          {people.filter(([id]) => id && id !== snapshot.user.id).map(([id, name]) => (
            <Tick key={id} name="mentions" value={id} defaultChecked={editable?.mentions.includes(id)}>{name}</Tick>
          ))}
        </details>
      </>,
      async (data, formData) => {
        await change('result', {
          draftId: draft?.id ?? null,
          keepFiles: formData.getAll('keepFiles'),
          body: data.body,
          mentions: formData.getAll('mentions'),
          files: await selectedFiles(formData),
        }, 'Черновик отчёта сохранён.');
      },
      'Сохранить черновик',
    );
  }

  function reviewProposal(item: InboxItem) {
    if (item.type === 'document') return;
    const resolve = (action: 'accept' | 'reject', data: Record<string, unknown> = {}) =>
      run(
        () => api(`/inbox/${item.id}/resolve`, { ...data, action }),
        action === 'reject' ? 'Черновик удалён.' : item.type === 'result' ? 'Отчёт опубликован.' : 'Предложение принято.',
      );
    show({
      title: item.type === 'task' ? 'Предложение задачи' : 'Черновик отчёта',
      submitLabel: item.type === 'task' ? 'Добавить на доску' : 'Опубликовать в задаче',
      dangerLabel: 'Отклонить',
      wide: item.type === 'task',
      onSubmit: (data) => resolve('accept', item.type === 'task' ? taskFormValues(data, true) : {}),
      onDanger: () => resolve('reject'),
      children: (
        <>
          {item.type === 'task' ? (
            <>
              {item.possibleDuplicate && <p className="muted">В пространстве уже есть похожая запись.</p>}
              <TaskForm
                task={{ ...item.taskFields, title:item.title, summary:item.body, criteria:item.criteria }}
                canManage
                people={people}
              />
            </>
          ) : (
            <>
              <h3>{item.title}</h3>
              <Markdown source={item.body} />
              {!!item.mentions.length && (
                <p className="small muted">{item.mentions.map(id => '@' + (userName(id))).join(', ')}</p>
              )}
            </>
          )}
          {!!item.attachments?.length && (
            <section className="entry-section"><h3>Вложения</h3><AttachmentList files={item.attachments} /></section>
          )}
        </>
      ),
    });
  }

  return {
    pending,
    newTask: () => edit(),
    edit: () => edit(task),
    claim: () =>
      direct('claim', () => changeTask(currentTask(), 'claim'), 'Задача за вами. Можно скопировать промпт.'),
    release: () =>
      form(
        'Вернуть задачу на доску',
        <p>
          Другой участник сможет взять задачу. Комментарии и отчёты сохранятся. Если PR открыт, сохраните
          работу и закройте его в GitHub.
        </p>,
        () => change('release', {}, 'Задача возвращена на доску.'),
        'Вернуть задачу',
      ),
    replace: () =>
      form(
        'Начать с новым PR',
        <p>Закрытый PR останется в истории. Для следующей попытки появится новая ветка.</p>,
        () => change('replace'),
        'Выдать новую ветку',
      ),
    copyPrompt: () => copy(developmentPrompt(currentTask().number, snapshot.origin)),
    copyUpdate: () =>
      copy(
        `Прочитай актуальную карточку и статус PR через MCP. Сохрани локальные изменения и обнови личную ветку относительно свежей origin/${snapshot.base}. При конфликте остановись и объясни варианты. Повтори проверки и сообщи результат.`,
      ),
    copyReview,
    // Комментарий не показывает уведомление: сообщение уже видно в обсуждении.
    comment: (body: string, mentions: string[]) => change('comment', {body, mentions}, null),
    addResult,
    hasEditableReport: !!editable,
    openReportDraft: draft ? () => reviewProposal(draft) : undefined,
    addAttachments: () => form(
      'Прикрепить файлы',
      <FileField limit={10 - (task?.attachments?.length ?? 0)} />,
      async (_, formData) => change('attachments', {files:await selectedFiles(formData)}, 'Файлы прикреплены.'),
      'Прикрепить',
    ),
    leadApprove: () => {
      if (!task?.pr || !canLeadApproveTask(task, snapshot)) return;
      const { pr, reviewRef } = task;
      const manualCI = pr.checks === 'disabled';
      let decision: Promise<Task> | undefined;
      form(
        'Решение руководителя · ' + task.number,
        <div className="review-dialog-content lead-approval">
          <div className="review-dialog-heading">
            <h3>{task.title}</h3>
            <p className="small">PR #{pr.number} · <code>{pr.head}</code></p>
            <p className="small">{pr.base} · <code>{pr.baseHead}</code></p>
          </div>
          <Notice>
            {task.assignee === snapshot.user.id && <strong>Вы принимаете собственную работу. </strong>}
            Вы берёте на себя техническое ревью. Команда увидит ваше имя и причину решения.
            Затем вам нужно будет выполнить Merge в GitHub из аккаунта @{snapshot.user.github}.
          </Notice>
          <section>
            <h4>Защищённые файлы</h4>
            {task.protectedChanges.length ? (
              <ul aria-label="Защищённые файлы">
                {task.protectedChanges.map(file => <li key={file}><code>{file}</code></li>)}
              </ul>
            ) : <p className="small muted">В списке изменений нет защищённых файлов.</p>}
          </section>
          <div className="review-dialog-links">
            <a href={'#task/' + task.id} onClick={close}>Карточка задачи</a>
            {!snapshot.demo && (
              <ExternalLink href={`https://github.com/${snapshot.repo}/pull/${pr.number}/files`}>Изменения в GitHub</ExternalLink>
            )}
          </div>
          <Area name="note" label="Причина решения" rows={3} placeholder="Что вы проверили и почему принимаете PR" />
          {manualCI && (
            <Tick name="ciConfirmed" required>Я проверил в GitHub, что CI прошёл для этого коммита</Tick>
          )}
          <Tick name="confirmed" required>Принимаю этот PR под личную ответственность</Tick>
        </div>,
        (data, fields) => {
          if (decision) return decision;
          const note = data.note?.trim();
          if (!note) throw new Error('Укажите причину решения.');
          if (!fields.has('confirmed')) throw new Error('Подтвердите личную ответственность.');
          if (manualCI && !fields.has('ciConfirmed')) throw new Error('Подтвердите проверку CI в GitHub.');
          // Keep the version shown in the dialog. A conflict requires opening a new dialog.
          decision = change('lead-approve', {
            head: pr.head, base: pr.baseHead, reviewRef, confirmed: true, note,
            ...(manualCI && { ciConfirmed: true }),
          }, 'Решение записано. Выполните Merge в GitHub из своего аккаунта.').catch(error => {
            if (!(error instanceof HttpError && error.status === 409)) decision = undefined;
            throw error;
          });
          return decision;
        },
        'Подтвердить решение',
      );
    },
    review: () => {
      if (!task?.pr || !task.reviewRef) return;
      const pr = task.pr;
      const canApprove = ['review', 'approved'].includes(task.status);
      const decide = (action: 'approve' | 'changes', data: FormValues) =>
        change(action, { note:data.note, head:pr.head, base:pr.baseHead });
      show({
        title: 'Ревью · ' + task.number,
        submitLabel: 'Принять',
        dangerLabel: 'Отклонить',
        onSubmit: canApprove ? (data) => decide('approve', data) : undefined,
        onDanger: (data) => decide('changes', data),
        children: (
          <div className="review-dialog-content">
            <div className="review-dialog-heading">
              <h3>{task.title}</h3>
              <div className="review-dialog-meta">
                <TaskStatus task={task} />
                <span className="small muted">PR #{pr.number} · <code>{pr.head.slice(0, 8)}</code> → <code>{pr.base}</code></span>
              </div>
            </div>
            <details className="details review-dialog-details">
              <DisclosureSummary>Описание, критерии и файлы</DisclosureSummary>
              <div className="review-dialog-context">
                {task.summary && <Markdown source={task.summary} />}
                <section>
                  <h4>Критерии готовности</h4>
                  <Markdown source={task.criteria} />
                </section>
                {!!pr.files.length && (
                  <ul aria-label="Изменённые файлы">{pr.files.map(file => <li key={file}><code>{file}</code></li>)}</ul>
                )}
                <AttachmentList files={task.attachments ?? []} />
              </div>
            </details>
            <div className="review-dialog-links">
              <a href={'#task/' + task.id} onClick={close}>Карточка задачи</a>
              {!snapshot.demo && <ExternalLink href={`https://github.com/${snapshot.repo}/pull/${pr.number}/files`}>Изменения в GitHub</ExternalLink>}
              <Button variant="quiet" icon="copy" onClick={copyReview}>Промпт для проверки</Button>
            </div>
            <Area name="note" label="Комментарий к решению" placeholder="Необязательно" rows={2} required={false} />
          </div>
        ),
      });
    },
    reviewProposal,
  };
}
