import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { docPath, documentLocation, latest } from '../../entities/document';
import { useWorkspaceView } from '../../entities/workspace';
import type { DocumentRecord, DocumentVersion } from '../../shared/api/contracts';
import { date, shortSha } from '../../shared/lib/format';
import { ActionLink, Button, DisclosureSummary, Fact, Notice, StatusLabel } from '../../shared/ui';
import { renderMarkdown, type Heading } from '../../shared/ui/renderMarkdown';
import { ArticleNeighbors, Breadcrumbs, DocLayout } from '../../widgets/document-navigation';
import { useDocumentLibrary } from '../../features/document-library';

type ArticleProps = {
  doc: DocumentRecord;
  version: DocumentVersion;
  section?: string;
};

function useCurrentHeading(outline: Heading[], section?: string) {
  const [visible, setVisible] = useState('');

  useLayoutEffect(() => {
    if (!section) return;
    const target = document.getElementById(section);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  }, [outline, section]);

  useEffect(() => {
    const headings = outline.flatMap(({ id }) => {
      const node = document.getElementById(id);
      return node ? [node] : [];
    });

    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      const stickyTop = Math.min(window.innerHeight * 0.2, 120);
      const navigatedTo = headings.find((node) => node.id === section);
      const bounds = navigatedTo?.getBoundingClientRect();
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const nearTop = bounds && bounds.top >= 0 && bounds.top < stickyTop * 2;
      const visibleAtEnd = bounds && atEnd && bounds.top >= 0 && bounds.bottom <= window.innerHeight;
      if (navigatedTo && (nearTop || visibleAtEnd)) {
        setVisible(navigatedTo.id);
        return;
      }
      const current = headings.findLast((node) => node.getBoundingClientRect().top <= stickyTop);
      setVisible(current?.id ?? headings[0]?.id ?? '');
    };
    const schedule = () => {
      if (frame === undefined) frame = window.requestAnimationFrame(update);
    };

    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [outline, section]);

  return visible || section || outline[0]?.id;
}

function TableOfContents({
  outline,
  current,
  documentId,
  revision,
  onNavigate,
}: {
  outline: Heading[];
  current?: string;
  documentId: number;
  revision: number;
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label="Содержание документа">
      <ul className="doc-outline">
        {outline.map(({ id, level, label }) => (
          <li key={id} className={level > 2 ? 'doc-outline-nested' : undefined}>
            <a
              href={docPath(documentId, revision, id)}
              aria-current={id === current ? 'location' : undefined}
              onClick={onNavigate}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function VersionHistory({ doc, version }: Pick<ArticleProps, 'doc' | 'version'>) {
  const { snapshot, userName, repoUrl } = useWorkspaceView();
  const linked = snapshot.tasks.find((task) => task.id === version.taskId);

  return (
    <details className="doc-history">
      <DisclosureSummary>История версий</DisclosureSummary>
      <dl className="doc-facts">
        <Fact label="Автор">{userName(version.by)}</Fact>
        <Fact label="Утвердил">{userName(version.approvedBy)}</Fact>
        {linked && (
          <Fact label="Задача">
            <a href={'#task/' + linked.id}>
              {linked.number} — {linked.title}
            </a>
          </Fact>
        )}
        {version.merge && !snapshot.demo && (
          <Fact label="Коммит">
            <a href={repoUrl + '/commit/' + version.merge}>{shortSha(version.merge)}</a>
          </Fact>
        )}
      </dl>
      <ol className="doc-versions" aria-label="Версии документа">
        {[...doc.versions].reverse().map((item) => (
          <li key={item.rev}>
            <a href={docPath(doc.id, item.rev)} aria-current={item.rev === version.rev ? 'page' : undefined}>
              Версия {item.rev}
            </a>
            <div>
              <p>{item.reason}</p>
              <small>
                {date(item.at)} — утвердил {userName(item.approvedBy)}
              </small>
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

export function DocArticle({ doc, version, section }: ArticleProps) {
  const { snapshot } = useWorkspaceView();
  const location = documentLocation(doc, snapshot.docFolders ?? []);
  const manager = useDocumentLibrary();
  const article = useMemo(
    () => renderMarkdown(version.body, { article: true, anchor: true }),
    [version.body],
  );
  const current = version.rev === latest(doc).rev;
  const currentHeading = useCurrentHeading(article.outline, section);
  const mobileContents = useRef<HTMLDetailsElement>(null);
  const hasOutline = article.outline.length > 0;
  const outlineProps = {
    outline: article.outline,
    current: currentHeading,
    documentId: doc.id,
    revision: version.rev,
  };

  function closeMobileContents() {
    if (mobileContents.current) mobileContents.current.open = false;
  }

  return (
    <DocLayout
      location={location}
      content={
        <div className="doc-reading">
          <Breadcrumbs location={location} inArticle />
          <article className="doc-article">
            <header>
              <h1>{version.title}</h1>
              <div className="doc-meta">
                <StatusLabel tone={current ? 'good' : 'quiet'}>
                  {current ? 'Утверждён' : 'Предыдущая версия'}
                </StatusLabel>
                <span>Версия {version.rev}</span>
                <time dateTime={version.at}>{date(version.at)}</time>
              </div>
              <div className="doc-actions">
                {current && <ActionLink variant="primary" href={'#write/' + doc.id}>Редактировать</ActionLink>}
                <ActionLink variant="secondary" href={`/api/documents/${doc.id}/${version.rev}/markdown`}>Скачать .md</ActionLink>
                {current && <Button variant="quiet" onClick={() => manager.copyAgentPrompt(location, doc)}>Скопировать промпт для MCP</Button>}
                {current && manager.canOrganize && <Button variant="quiet" onClick={() => manager.moveDocument(doc)}>Переместить</Button>}
              </div>
            </header>
            {!current && (
              <Notice>
                Вы открыли предыдущую версию. <a href={docPath(doc.id)}>Перейти к текущей версии</a>
              </Notice>
            )}
            {hasOutline && (
              <details className="doc-mobile-contents" ref={mobileContents}>
                <DisclosureSummary>На этой странице</DisclosureSummary>
                <TableOfContents {...outlineProps} onNavigate={closeMobileContents} />
              </details>
            )}
            <div className="doc-body" dangerouslySetInnerHTML={{ __html: article.html }} />
          </article>
          <VersionHistory doc={doc} version={version} />
          <ArticleNeighbors documents={snapshot.docs} current={doc} />
        </div>
      }
      outline={
        hasOutline && (
          <aside className="doc-contents">
            <h2>На этой странице</h2>
            <TableOfContents {...outlineProps} />
          </aside>
        )
      }
    />
  );
}
