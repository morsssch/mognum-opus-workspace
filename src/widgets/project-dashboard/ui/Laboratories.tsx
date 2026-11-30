import type { Snapshot } from '../../../shared/api/contracts';
import { ExternalLink, Icon } from '../../../shared/ui';
import { DashboardPanel } from './atoms';

export function Laboratories({ labs }: {labs: Snapshot['labs']}) {
  return (
    <DashboardPanel title="Лаборатории" icon="terminal">
      <ul className="lab-links">
        {labs.map(lab => (
          <li key={lab.url}>
            <ExternalLink href={lab.url}>
              <span className="lab-person">
                <strong>{lab.name}</strong>
                {lab.mine && <small>Ваша лаборатория</small>}
              </span>
              <span className="lab-host">{new URL(lab.url).hostname} <Icon name="external" /></span>
            </ExternalLink>
          </li>
        ))}
      </ul>
      <ExternalLink className="lab-shared" href="https://dev.mognum.pro/">
        Общая сборка <Icon name="external" />
      </ExternalLink>
    </DashboardPanel>
  );
}
