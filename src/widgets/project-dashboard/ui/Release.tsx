import { date, shortSha } from '../../../shared/lib/format';
import { TextLink } from '../../../shared/ui';
import type { DashboardModel } from '../model';
import { DashboardPanel } from './atoms';

type ReleaseProps = {
  model: Pick<DashboardModel, 'release' | 'integrated'>;
  repoUrl: string;
  demo: boolean;
  base: string;
};

export function Release({ model, repoUrl, demo, base }: ReleaseProps) {
  const { release, integrated } = model;
  const revision =
    release ??
    (integrated && {
      tag: base,
      at: integrated.completed.at,
      commit: integrated.completed.merge,
    });
  if (!revision) return null;

  return (
    <DashboardPanel
      title={release ? 'Сборка игры' : 'Последнее слияние'}
      icon="package"
      action={<TextLink href="#history">История игры</TextLink>}
    >
      <div className="dashboard-release row-meta">
        <strong>{revision.tag}</strong>
        <time dateTime={revision.at}>{date(revision.at)}</time>
        {demo ? (
          <code title={revision.commit}>{shortSha(revision.commit)}</code>
        ) : (
          <TextLink
            external
            href={repoUrl + '/commit/' + revision.commit}
            aria-label={'Коммит ' + shortSha(revision.commit)}
          >
            <code>{shortSha(revision.commit)}</code>
          </TextLink>
        )}
      </div>
    </DashboardPanel>
  );
}
