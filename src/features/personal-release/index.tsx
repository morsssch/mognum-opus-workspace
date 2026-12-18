import { useEffect, useRef, useState } from 'react';
import { useWorkspace, useWorkspaceAction, useWorkspaceView } from '../../entities/workspace';
import { api, HttpError } from '../../shared/api/client';
import type { PersonalReleasePreview, PersonalReleaseRun } from '../../shared/api/contracts';
import { date, errorMessage } from '../../shared/lib/format';
import { Area, Button, Notice, Panel, SectionHeader, Tick } from '../../shared/ui';
import { ReleaseChanges } from './ReleaseChanges';

export function useReleaseStatus() {
  const { expire } = useWorkspace();
  const [run, setRun] = useState<PersonalReleaseRun | null>();
  const [pairingId, setPairingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const version = useRef(0);
  function record(next: PersonalReleaseRun | null) {
    version.current++;
    setRun(next);
    setPairingId(null);
    setError('');
  }
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      const current = version.current;
      try {
        const value = await api('/personal-release/status');
        if (active && current === version.current) {
          setRun(value.run);
          setPairingId(value.pairingId ?? null);
          setError('');
        }
      } catch (problem) {
        if (active && current === version.current) {
          if (problem instanceof HttpError && problem.status === 401) expire();
          else setError('Не удалось обновить статус. Повторяем запрос…');
        }
      }
      if (active) timer = setTimeout(read, 5000);
    }
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [expire]);
  return { run, record, pairingId, error };
}

interface ReleaseProps {
  id: string;
  record: (run: PersonalReleaseRun | null) => void;
}

export function CancelRelease({ id, record }: ReleaseProps) {
  const execute = useWorkspaceAction();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function cancel() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await execute(async () => record((await api('/personal-release/cancel', { id })).run), null);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <p className="muted small">Остановка отменит оставшиеся шаги. Уже выполненные слияния и выкладки сохранятся.</p>
      {error && <p role="alert" className="error">{error}</p>}
      <Button variant="danger" busy={busy} onClick={cancel}>Остановить выпуск</Button>
    </div>
  );
}

export function ReleaseComposer({ id, record }: ReleaseProps) {
  const { snapshot } = useWorkspaceView();
  const execute = useWorkspaceAction();
  const [selected, setSelected] = useState<string[]>([]);
  const [other, setOther] = useState('');
  const [devOnly, setDevOnly] = useState(false);
  const [preview, setPreview] = useState<PersonalReleasePreview | null>(null);
  const [note, setNote] = useState('Принимаю выбранные изменения под личную ответственность. Разрешаю выпуск после успешных проверок.');
  const [busy, setBusy] = useState<'preview' | 'approve' | null>(null);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const review = useRef<HTMLElement>(null);
  const tasks = snapshot.tasks.filter(task =>
    task.assignee === snapshot.user.id && task.branch?.startsWith('artur/') && !task.completed &&
    !task.archivedAt && !task.syncError && !task.changes &&
    (task.pr ? ['review', 'checks', 'approved'].includes(task.status) : task.status === 'active'));
  const branches = devOnly ? [] : [...selected, ...other.split(/\r?\n/).map(line => line.trim()).filter(Boolean)];
  const missing = selected.some(branch => !tasks.some(task => task.branch === branch));
  const canCheck = devOnly || (!missing && branches.length > 0);

  function reset() {
    setPreview(null);
    setError('');
  }
  useEffect(() => {
    if (missing) {
      setSelected(selected.filter(branch => tasks.some(task => task.branch === branch)));
      setPreview(null);
      setError('Список ваших задач изменился. Проверьте выбор заново.');
    }
  }, [missing, selected, tasks]);
  useEffect(() => {
    if (!preview) return;
    review.current?.focus();
    const timer = setTimeout(() => {
      setPreview(null);
      setError('Срок проверки истёк. Проверьте состав ещё раз.');
    }, Math.max(0, Date.parse(preview.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [preview]);

  async function check() {
    if (!canCheck || pending.current) return;
    reset();
    pending.current = true;
    setBusy('preview');
    try {
      const next = await execute(() => api('/personal-release/preview', { id, branches }), null);
      if (next.id !== id || !next.fingerprint || !Number.isFinite(Date.parse(next.expiresAt)) ||
          next.items.length !== branches.length ||
          next.items.some((item, index) => item.branch !== branches[index])) {
        throw new Error('Состав выпуска изменился. Проверьте выбранные ветки заново.');
      }
      setPreview(next);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(null);
      pending.current = false;
    }
  }
  async function approve() {
    if (!preview || pending.current || !note.trim() || !canCheck) return;
    pending.current = true;
    setBusy('approve');
    setError('');
    try {
      await execute(async () => {
        const { run } = await api('/personal-release/approve', {
          id, fingerprint: preview.fingerprint, note: note.trim(), confirmed: true,
        });
        if (!run || run.id !== id) throw new Error('Проверьте статус выпуска перед повторным запуском.');
        record(run);
      }, null);
    } catch (problem) {
      setPreview(null);
      setError(errorMessage(problem));
    } finally {
      setBusy(null);
      pending.current = false;
    }
  }
  return (
    <div className="release-composer">
      <Panel className="stack" aria-labelledby="release-source">
        <SectionHeader icon="git" id="release-source" title="Что выпустить" />
        <Tick checked={devOnly} disabled={!!busy} onChange={event => {
          setDevOnly(event.target.checked);
          reset();
        }}>Только текущий dev</Tick>
        {devOnly ? (
          <p className="small muted">На mognum.pro перейдёт проверенная версия dev без дополнительных веток.</p>
        ) : (
          <>
            {!!tasks.length && (
              <fieldset disabled={!!busy} className="release-tasks">
                <legend>Мои задачи</legend>
                {tasks.map(task => {
                  const branch = task.branch;
                  return branch && (
                    <Tick key={task.id} checked={selected.includes(branch)} onChange={event => {
                      setSelected(event.target.checked ? [...selected, branch] : selected.filter(item => item !== branch));
                      reset();
                    }}>
                      <span>{task.number} · {task.title}<code className="release-branch">{branch}</code></span>
                    </Tick>
                  );
                })}
              </fieldset>
            )}
            <div>
              <Area label="Ветки без карточек" placeholder="artur/…" rows={2} required={false} disabled={!!busy}
                aria-describedby="release-hint" value={other} onChange={event => {
                  setOther(event.target.value);
                  reset();
                }} />
              <p className="field-hint" id="release-hint">По одной ветке artur/* из GitHub на строку.
                В каждой нужен один коммит от develop. Его заголовок станет названием карточки.</p>
            </div>
          </>
        )}
        {error && <p role="alert" className="error">{error}</p>}
        <Button variant={preview ? 'secondary' : 'primary'} icon="review" onClick={check}
          disabled={!canCheck || !!busy} busy={busy === 'preview'}>Проверить состав</Button>
      </Panel>
      {preview && !missing ? (
        <section className="panel stack release-preview" ref={review} tabIndex={-1} aria-labelledby="release-check">
          <SectionHeader icon="review" id="release-check" title="Состав выпуска" />
          <ReleaseChanges preview={preview} />
          <Notice>
            {devOnly
              ? 'После проверки помощник перенесёт текущий dev в main и на mognum.pro.'
              : 'Помощник объединит изменения в develop, обновит dev.mognum.pro и после проверок перенесёт выпуск в main и на mognum.pro.'}
            {' '}Повторного подтверждения не будет. Подтверждайте только выпуск, который открыли со своего ПК.
          </Notice>
          <Area label="Причина решения" value={note} maxLength={1000} rows={2} disabled={!!busy}
            onChange={event => setNote(event.target.value)} />
          <p className="muted small">Проверка действует до {date(preview.expiresAt)}.</p>
          <Button variant="primary" icon="upload" busy={busy === 'approve'} disabled={!note.trim() || !!busy}
            onClick={approve}>Подтвердить выпуск на dev и mognum.pro</Button>
        </section>
      ) : (
        <Panel className="stack release-guide">
          <SectionHeader icon="review" title="Порядок выпуска" />
          <ol className="start-guide">
            <li>
              <strong>Выберите до восьми веток</strong>
              <p>Проверка покажет файлы и коммиты. Ветки должны быть отправлены в GitHub и не менять общие файлы.</p>
            </li>
            <li>
              <strong>Подтвердите состав один раз</strong>
              <p>Помощник проведёт выбранные изменения через dev.mognum.pro и перенесёт проверенную сборку на mognum.pro.</p>
            </li>
            <li>
              <strong>Дождитесь результата</strong>
              <p>Оставьте помощник открытым на ПК. Ход проверок и ссылки на PR появятся здесь.</p>
            </li>
          </ol>
        </Panel>
      )}
    </div>
  );
}
