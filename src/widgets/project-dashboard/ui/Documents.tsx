import { categories, docPath } from '../../../entities/document';
import { date } from '../../../shared/lib/format';
import type { DashboardModel } from '../model';
import { TextLink, LinkedRow } from '../../../shared/ui';
import { DashboardPanel } from './atoms';

export function Documents({ documents }: { documents: DashboardModel['recentDocs'] }) {
  if (!documents.length) return null;
  return (
    <DashboardPanel
      title="Свежие документы"
      icon="book"
      action={<TextLink href="#docs">Документация</TextLink>}
    >
      <ul className="linked-rows">
        {documents.map(({ document, version }) => (
          <LinkedRow
            key={document.id}
            title={version.title}
            href={docPath(document.id, version.rev)}
            meta={<span>{categories[document.category][0]}</span>}
            aside={<time dateTime={version.at}>{date(version.at)}</time>}
          />
        ))}
      </ul>
    </DashboardPanel>
  );
}
