import { useWorkspaceView } from '../../entities/workspace';
import type { PersonalReleasePreview } from '../../shared/api/contracts';
import { DisclosureSummary, ExternalLink, Fact, StatusLabel, TextLink } from '../../shared/ui';

function Files({ files, title }: { files: string[]; title: string }) {
  if (!files.length) return null;
  return (
    <details className="details">
      <DisclosureSummary>{title} · {files.length}</DisclosureSummary>
      <ul className="release-files">{files.map(file => <li key={file}><code>{file}</code></li>)}</ul>
    </details>
  );
}

export function ReleaseChanges({ preview }: { preview: PersonalReleasePreview }) {
  const { repoUrl } = useWorkspaceView();
  const { main, develop, items, releasePr, releaseFiles } = preview;
  return (
    <>
      <dl className="release-versions">
        <Fact label="Текущий main">
          <ExternalLink href={repoUrl + '/commit/' + main}><code>{main}</code></ExternalLink>
        </Fact>
        <Fact label="Текущий develop">
          <ExternalLink href={repoUrl + '/commit/' + develop}><code>{develop}</code></ExternalLink>
        </Fact>
      </dl>
      <div>
        <div className="row-meta">
          <TextLink external href={repoUrl + '/compare/' + main + '..' + develop}>Сравнить main и develop</TextLink>
          {releasePr && <TextLink external href={repoUrl + '/pull/' + releasePr}>Релизный PR #{releasePr}</TextLink>}
        </div>
        <Files title="Уже в develop" files={releaseFiles} />
      </div>
      {!!items.length && (
        <ol className="item-list release-items">
          {items.map(item => (
            <li key={item.branch}>
              <h3>
                {item.taskId ? (
                  <a href={'#task/' + item.taskId} target="_blank" rel="noopener noreferrer">
                    T-{String(item.taskId).padStart(3, '0')}
                  </a>
                ) : 'Новая карточка'}
                {' · '}{item.title}
              </h3>
              <code className="release-branch">{item.branch}</code>
              <ExternalLink href={repoUrl + '/commit/' + item.head}><code>{item.head}</code></ExternalLink>
              <div className="row-meta">
                <TextLink external href={repoUrl + '/compare/' + develop + '...' + item.head}>Посмотреть изменения</TextLink>
                {item.pr && <TextLink external href={repoUrl + '/pull/' + item.pr}>PR #{item.pr}</TextLink>}
                {item.technical && <StatusLabel tone="warn">Техническая приёмка</StatusLabel>}
              </div>
              {!!item.protectedFiles.length && (
                <div className="release-protected">
                  <strong className="small">Защищённые файлы</strong>
                  <ul className="release-files">
                    {item.protectedFiles.map(file => <li key={file}><code>{file}</code></li>)}
                  </ul>
                </div>
              )}
              <Files title="Изменённые файлы" files={item.files} />
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
