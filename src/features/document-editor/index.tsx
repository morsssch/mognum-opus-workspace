import { useRef, useState, type FormEvent } from 'react';
import { categories, docPath, latest } from '../../entities/document';
import { useWorkspaceAction, useWorkspaceView } from '../../entities/workspace';
import { api } from '../../shared/api/client';
import type { DocumentCategory, DocumentFolder, DocumentRecord } from '../../shared/api/contracts';
import { errorMessage, requestId } from '../../shared/lib/format';
import { navigate } from '../../shared/lib/router';
import { Area, Button, DisclosureSummary, Field, Notice, Segmented, Select } from '../../shared/ui';
import { useCopy, useDialog } from '../../shared/ui/Feedback';
import { clearDraft, draftKey, fresh, restoreDraft, saveDraft } from './draft';
import { MarkdownEditor, markdownLimit, type EditorView } from './MarkdownEditor';
export { clearDocumentDrafts } from './draft';

export function DocumentEditor({ doc, category, folder, importOnOpen }: {
  doc?: DocumentRecord;
  category?: DocumentCategory;
  folder?: DocumentFolder;
  importOnOpen?: boolean;
}) {
  const { snapshot } = useWorkspaceView();
  const key = draftKey(snapshot.repo, snapshot.user.id, doc?.id, folder?.id ?? category);
  const [draft, setDraft] = useState(() => restoreDraft(key) ?? fresh(doc, category));
  const draftRef = useRef(draft);
  const [view, setView] = useState<EditorView>('blocks');
  const [storageFailed, setStorageFailed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editorRevision, setEditorRevision] = useState(0);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const run = useWorkspaceAction(), copy = useCopy(), { show } = useDialog();
  const version = doc ? latest(doc) : null;
  const stale = version !== null && draft.baseRev !== version.rev;
  const returnPath = doc ? docPath(doc.id) : undefined;

  function update(patch: Partial<typeof draft>) {
    const next = { ...draftRef.current, ...patch, requestId: requestId() };
    draftRef.current = next;
    setDraft(next);
    setStorageFailed(!saveDraft(key, next));
  }

  async function readFile(file?: File) {
    if (!file || busy || importing) return;
    setError('');
    setImporting(true);
    try {
      if (!/\.(md|markdown)$/i.test(file.name) || file.size > markdownLimit * 4) {
        throw new Error('Выберите файл .md или .markdown с текстом до 32 000 символов.');
      }
      let body: string;
      try {
        body = new TextDecoder('utf-8', { fatal:true }).decode(await file.arrayBuffer()).replace(/\r\n?/g, '\n');
      } catch {
        throw new Error('Сохраните Markdown в кодировке UTF-8 и попробуйте снова.');
      }
      if (body.length > markdownLimit || !body.trim()) throw new Error('В файле должен быть текст до 32 000 символов.');
      const title = draftRef.current.title || (body.match(/^#\s+([^\n]+)\s*$/m)?.[1] ?? file.name.replace(/\.(md|markdown)$/i, '')).trim().slice(0, 180);
      const apply = () => {
        update({ body, title });
        setView('blocks');
        setEditorRevision((revision) => revision + 1);
      };
      if (draftRef.current.body.trim()) {
        show({
          title:'Заменить текст черновика?',
          children:<p>Будет загружен файл «{file.name}». При необходимости скопируйте текущий текст перед заменой.</p>,
          submitLabel:'Заменить текст',
          onSubmit:apply,
        });
      } else apply();
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setImporting(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stale || importing) return;
    if (!draft.body.trim()) { setError('Добавьте текст статьи.'); return; }
    setBusy(true);
    setError('');
    try {
      await run(
        () => api('/inbox', { ...draft, type:'document', documentId:doc?.id,
          folderId:doc ? undefined : folder?.id, taskId:draft.taskId.trim() || null,
          reason:draft.reason }),
        'Правка отправлена на рассмотрение.',
      );
      clearDraft(key);
      navigate('docs/changes');
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  const restart = () => show({
    title:'Начать от новой версии',
    children:<p>Текст в редакторе заменится опубликованной версией. Скопируйте свой текст перед заменой, если хотите его сохранить.</p>,
    submitLabel:'Открыть новую версию',
    onSubmit:() => {
      clearDraft(key);
      const next = fresh(doc, category);
      draftRef.current = next;
      setDraft(next);
      setEditorRevision((revision) => revision + 1);
      setStorageFailed(false);
      setError('');
    },
  });

  return (
    <form className="article-editor" method="post" aria-busy={busy} onSubmit={submit}>
      <header className="editor-actions">
        <div>
          <h1>{doc ? 'Редактирование статьи' : 'Новая статья'}</h1>
          <p className="muted">{version ? 'Черновик от версии ' + draft.baseRev : folder ? 'Папка ' + folder.name : 'Черновик статьи'}</p>
        </div>
        <div className="doc-action-group">
          {returnPath && <a href={returnPath}>К документу</a>}
          <Button type="submit" variant="primary" busy={busy} disabled={stale || importing}>Отправить на рассмотрение</Button>
        </div>
      </header>
      {error && <div className="error" role="alert">{error}</div>}
      {stale && (
        <Notice>
          <p>Опубликована версия {version.rev}. Скопируйте черновик, чтобы перенести правки в свежую версию.</p>
          <div className="actions">
            <Button variant="quiet" onClick={() => copy(draft.body)}>Скопировать черновик</Button>
            <Button onClick={restart}>Открыть свежую версию в редакторе</Button>
          </div>
        </Notice>
      )}
      <Field label="Название" value={draft.title} onChange={(event) => update({ title:event.target.value })} />
      {!doc && !folder && (
        <Select name="category" label="Раздел" options={(Object.keys(categories) as DocumentCategory[]).map((id) => [id, categories[id][0]])}
          value={draft.category} onChange={(value) => update({ category:value })} />
      )}
      <div className="editor-controls">
        <Segmented<EditorView> label="Режим статьи" items={[['blocks', 'Правка на странице'], ['source', 'Markdown'], ['preview', 'Чтение']]}
          value={view} onChange={setView} />
        <Button onClick={() => fileInput.current?.click()} busy={importing}>Импорт .md</Button>
        <input ref={fileInput} type="file" accept=".md,.markdown" hidden onChange={(event) => {
          void readFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }} />
      </div>
      <div className="editor-surface" data-dragging={dragging}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          setDragging(false);
          if (event.dataTransfer.files.length !== 1) { setError('Перетащите один Markdown-файл.'); return; }
          void readFile(event.dataTransfer.files[0]);
        }}>
        {(importOnOpen && !draft.body.trim()) && <p className="editor-drop-hint">Перетащите сюда Markdown-файл или нажмите «Импорт .md».</p>}
        <MarkdownEditor key={view + ':' + editorRevision} value={draft.body} view={view} onChange={(body) => update({ body })} />
      </div>
      <details className="editor-publish-options">
        <DisclosureSummary>Дополнительно к публикации</DisclosureSummary>
        <Field label="Связанная задача" required={false} value={draft.taskId} maxLength={18}
          onChange={(event) => update({ taskId:event.target.value })} />
        <Area label="Зачем нужна правка" required={false} value={draft.reason} maxLength={4000}
          onChange={(event) => update({ reason:event.target.value })} />
      </details>
      <p className="editor-save-state">{storageFailed ? 'Черновик не удалось сохранить в браузере. Скопируйте текст перед закрытием.' :
        'Черновик хранится в браузере. Статья появится в библиотеке после утверждения в разделе «Правки документации».'}</p>
    </form>
  );
}
