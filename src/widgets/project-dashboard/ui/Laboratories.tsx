import { useEffect, useState } from 'react';
import type { Snapshot } from '../../../shared/api/contracts';
import { ExternalLink, Icon } from '../../../shared/ui';
import { DashboardPanel } from './atoms';

type Lab = Snapshot['labs'][number];

function LabCard({ lab }: { lab: Lab }) {
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const preview = lab.preview !== failedPreview ? lab.preview : null;
  return (
    <li>
      <ExternalLink className={lab.mine ? 'lab-card mine' : 'lab-card'} href={lab.url}
        aria-label={lab.mine ? lab.name + ' · Ваша лаборатория' : lab.name}>
        <span className="lab-screen">
          {preview ? (
            <img src={preview} alt="" decoding="async" onError={() => setFailedPreview(preview)} />
          ) : (
            <span className="lab-empty">
              <Icon name="image" size={22} />
              {lab.published === false ? 'Нет сборки' : 'Нет снимка'}
            </span>
          )}
        </span>
        <span className="lab-caption">
          <strong>{lab.name}</strong>
          {lab.mine ? <small>Ваша</small> : <Icon name="external" size={14} />}
        </span>
      </ExternalLink>
    </li>
  );
}

function ReleaseButton({ at }: { at: string | null }) {
  const target = at ? Date.parse(at) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    function tick() {
      const current = Date.now();
      setNow(current);
      if (current >= target) window.clearInterval(id);
    }
    const id = window.setInterval(tick, 1000);
    tick();
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', tick);
    };
  }, [target]);

  const seconds = Math.max(0, Math.ceil((target - now) / 1000));
  const pad = (value: number) => String(value).padStart(2, '0');
  const time = [
    pad(Math.floor(seconds / 86400)) + 'd',
    pad(Math.floor(seconds / 3600) % 24) + 'h',
    pad(Math.floor(seconds / 60) % 60) + 'm',
    pad(seconds % 60) + 's',
  ].join(' ');
  const title = at ? 'Начало релиза ' + new Date(target).toLocaleString('ru-RU',
    {dateStyle:'long', timeStyle:'short', timeZone:'Europe/Moscow'}) + ' МСК' : 'Дата релиза пока не утверждена';
  return <ExternalLink className="btn primary lab-release" href="https://mognum.pro/" title={title}>
    Релиз <span className="lab-countdown">{at ? time : 'Дата уточняется'}</span>
  </ExternalLink>;
}

export function Laboratories({ labs, releaseAt }: { labs: Lab[]; releaseAt: string | null }) {
  return (
    <DashboardPanel title="Лаборатории" icon="terminal" className="dashboard-labs">
      <ul className="lab-cards">
        {labs.map(lab => <LabCard key={lab.url} lab={lab} />)}
      </ul>
      <div className="lab-actions">
        <ExternalLink className="btn secondary" href="https://dev.mognum.pro/">Предварительная сборка</ExternalLink>
        <ReleaseButton at={releaseAt} />
      </div>
    </DashboardPanel>
  );
}
