import type { PersonalReleaseRun } from '../../shared/api/contracts';
import { date } from '../../shared/lib/format';
import { ActionLink, ExternalLink, PageTitle, Panel, SectionHeader } from '../../shared/ui';
import { useWorkspaceView } from '../../entities/workspace';
import { CancelRelease, ReleaseComposer, useReleaseStatus } from '../../features/personal-release';
import './release.css';

const states = {
  running: { label: 'Выпуск выполняется', icon: 'progress' },
  failed: { label: 'Выпуск остановлен', icon: 'warning' },
  cancelled: { label: 'Выпуск отменён', icon: 'neutral' },
  done: { label: 'Выпуск завершён', icon: 'success' },
} as const;

function Progress({ run, record }: { run: PersonalReleaseRun; record: (run: PersonalReleaseRun | null) => void }) {
  const state = states[run.state];
  return (
    <Panel className="stack release-progress" data-state={run.state} aria-labelledby="release-status">
      <SectionHeader icon={state.icon} id="release-status" title={state.label}
        action={<time className="small muted" dateTime={run.updatedAt}>{date(run.updatedAt)}</time>} />
      <p role="status">{run.message}</p>
      {run.state === 'running' && <p className="muted small">Оставьте помощник открытым на ПК до завершения выпуска.</p>}
      {!!run.progress.length && (
        <ol className="release-events">
          {run.progress.map(({ at, text, url }, index) => (
            <li key={at + '-' + index}>
              <time className="muted small" dateTime={at}>{date(at)}</time>
              <span>{text} {url && <ExternalLink href={url}>Открыть в GitHub</ExternalLink>}</span>
            </li>
          ))}
        </ol>
      )}
      {run.state === 'done' && (
        <div className="row-meta">
          <ExternalLink href="https://dev.mognum.pro/">dev.mognum.pro</ExternalLink>
          <ExternalLink href="https://mognum.pro/">mognum.pro</ExternalLink>
        </div>
      )}
      {run.state === 'running' && <CancelRelease id={run.id} record={record} />}
    </Panel>
  );
}

function PersonalRelease({ id }: { id?: string }) {
  const { run, record, pairingId, error } = useReleaseStatus();
  const active = run?.state === 'running';
  const used = id && id === run?.id;
  return (
    <div className="personal-release">
      <PageTitle title="Выпуск" summary="Личный выпуск @archberg через dev на mognum.pro" />
      <div className="stack">
        {error && <p role="alert" className="error">{error}</p>}
        {run === undefined && !error && <p role="status">Проверяем статус выпуска…</p>}
        {id && !used && !active && run !== undefined && <ReleaseComposer id={id} record={record} />}
        {(!id || used) && !active && (
          <Panel className="stack">
            <SectionHeader icon="terminal" title="Как начать выпуск" />
            {pairingId && pairingId !== run?.id && /^[0-9a-f]{64}$/.test(pairingId) && !error ? (
              <>
                <p>Помощник на ПК готов. Выберите изменения и проверьте их перед подтверждением.</p>
                <ActionLink variant="primary" icon="arrow" href={'#release/' + pairingId}>Подготовить выпуск</ActionLink>
              </>
            ) : (
              <>
                <p>Откройте на своём ПК ярлык «Выпуск Mognum» или попросите Codex подготовить выпуск.</p>
                <p className="small muted">В открывшемся окне выберите изменения, проверьте состав и подтвердите обе выкладки один раз.</p>
              </>
            )}
          </Panel>
        )}
        {run && <Progress run={run} record={record} />}
      </div>
    </div>
  );
}

export function ReleasePage({ id, version, query }: { id?: string; version?: string; query?: string }) {
  const { canRelease } = useWorkspaceView();
  if (!canRelease) return <PageTitle title="Раздел недоступен" />;
  const paired = id && /^[0-9a-f]{64}$/.test(id) && version === undefined && !query;
  return <PersonalRelease id={paired ? id : undefined} />;
}
