import { Folder, LayoutGrid, List } from 'lucide-react';
import { useState } from 'react';
import { categories, docPath, folderChain, folderEntries, folderLocation, latest, matchingDocuments } from '../../entities/document';
import { useDocumentLibrary } from '../../features/document-library';
import { useWorkspaceView } from '../../entities/workspace';
import { date } from '../../shared/lib/format';
import { ActionLink, Button, Empty, Icon, PageTitle, Search, Select } from '../../shared/ui';
import { DocArticle } from './Article';
import { Breadcrumbs, DocLayout } from '../../widgets/document-navigation';
import { ProposalEntry } from '../../widgets/proposal-entry';

type View = 'list' | 'tiles';
const viewPreference = 'mognum:documentation-view';

function readView(): View {
  try {
    return localStorage.getItem(viewPreference) === 'tiles' ? 'tiles' : 'list';
  } catch {
    return 'list';
  }
}

function ViewSwitch({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <div className="doc-view-switch" role="group" aria-label="Вид документов">
      <button
        type="button"
        title="Список"
        aria-label="Список"
        aria-pressed={view === 'list'}
        onClick={() => onChange('list')}
      >
        <List aria-hidden="true" size={18} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        title="Плитки"
        aria-label="Плитки"
        aria-pressed={view === 'tiles'}
        onClick={() => onChange('tiles')}
      >
        <LayoutGrid aria-hidden="true" size={18} strokeWidth={1.75} />
      </button>
    </div>
  );
}

function DocumentChanges() {
  const { snapshot } = useWorkspaceView();
  const entries = snapshot.manualEntries.filter(item => item.type === 'document');
  return (
    <>
      <PageTitle title="Правки документации" action={<ActionLink href="#docs">К документации</ActionLink>} />
      <div className="inbox-list">
        {entries.length ? entries.map(item => <ProposalEntry item={item} key={item.id} />)
          : <Empty>Правок пока нет.</Empty>}
      </div>
    </>
  );
}

export function DocsPage({ id, version, query: routeQuery = '' }: { id?: string; version?: string; query?: string }) {
  const [view, setView] = useState(readView);
  const [query, setQuery] = useState<{ path?: string; value: string }>({ value: '' });
  const { snapshot } = useWorkspaceView();
  const manager = useDocumentLibrary();
  const [sort, setSort] = useState<'name' | 'recent'>('name');
  const foldersData = snapshot.docFolders ?? [];
  const location = folderLocation(id, version, foldersData);
  const { group, category, folder } = location;
  const pathname = (folder?.id ?? category ?? group?.id ?? '') + '?' + routeQuery;
  const search = query.path === pathname ? query.value : new URLSearchParams(routeQuery).get('q') ?? '';
  const searching = search.trim().length > 0;
  const folders = searching ? [] : folderEntries(location, foldersData);
  const documents = group && !category && !searching ? [] : matchingDocuments(snapshot.docs, location, search, foldersData);
  if (sort === 'recent') documents.sort((a, b) => latest(b).at.localeCompare(latest(a).at));
  const fileListEmpty = folders.length === 0 && documents.length === 0;
  const title = folder?.name ?? (category ? categories[category][0] : (group?.name ?? 'Документация'));
  const writerQuery = new URLSearchParams();
  const initialCategory = category ?? group?.categories[0];
  if (initialCategory) writerQuery.set('category', initialCategory);
  if (folder) writerQuery.set('folder', folder.id);
  const newArticle = '#write/new' + (writerQuery.size ? '?' + writerQuery : '');
  const importArticle = '#write/new?' + new URLSearchParams([...writerQuery, ['import', '1']]);
  const missingFolder = id === 'folder' && !folder;
  const emptyFolder = folder && !foldersData.some((item) => item.parentId === folder.id) &&
    !snapshot.docs.some((doc) => doc.folderId === folder.id);

  function changeView(next: View) {
    setView(next);
    try {
      localStorage.setItem(viewPreference, next);
    } catch {
      // The view still switches in this page when storage is disabled.
    }
  }

  if (id === 'changes') return <DocumentChanges />;

  return (
    <DocLayout
      location={location}
      browsing
      content={
        <section className="doc-library" aria-label="Библиотека">
          <Breadcrumbs location={location} />
          <PageTitle
            title={title}
            action={
              <div className="doc-action-group">
                <ActionLink variant="quiet" href="#docs/changes">Правки документации</ActionLink>
                <ActionLink variant="secondary" href={importArticle}>Импорт .md</ActionLink>
                <ActionLink variant="primary" icon="add" href={newArticle}>Новая статья</ActionLink>
              </div>
            }
          />
          <div className="doc-library-toolbar">
            <Search
              label="Поиск по документации"
              placeholder={group ? 'Поиск в папке' : 'Поиск по документам'}
              value={search}
              onChange={(event) => setQuery({ path: pathname, value: event.target.value })}
            />
            <div className="doc-action-group">
              <Select name="documentSort" label="Сортировка" value={sort} onChange={setSort}
                options={[[ 'name', 'По названию'], ['recent', 'По дате изменения']]} />
              <ViewSwitch view={view} onChange={changeView} />
            </div>
          </div>
          <div className="doc-library-actions">
            {manager.canOrganize && category && <Button onClick={() => manager.editFolder(location)}>Новая папка</Button>}
            {manager.canOrganize && folder && <Button variant="quiet" onClick={() => manager.editFolder(location, true)}>Изменить папку</Button>}
            {manager.canOrganize && emptyFolder && <Button variant="quiet" onClick={() => manager.removeFolder(location)}>Удалить пустую папку</Button>}
            <Button variant="quiet" onClick={() => manager.copyAgentPrompt(location)}>Скопировать промпт для MCP</Button>
            {searching && <Button variant="quiet" onClick={() => setQuery({ path: pathname, value:'' })}>Очистить поиск</Button>}
            {searching && group && <ActionLink variant="quiet" href={'#docs?' + new URLSearchParams({ q:search })}>Искать во всей библиотеке</ActionLink>}
          </div>
          {missingFolder ? (
            <Empty>Папка недоступна. Откройте нужный раздел в дереве папок.</Empty>
          ) : fileListEmpty ? (
            <Empty>{searching ? 'По этому запросу ничего нет.' : 'В папке пока нет документов.'}</Empty>
          ) : (
            <div className="doc-files" data-view={view}>
              {view === 'list' && (
                <div className="doc-files-columns" aria-hidden="true">
                  <span>Название</span>
                  <span>Версия</span>
                  <span>Изменён</span>
                </div>
              )}
              <ul className="doc-list" role="list" aria-label="Папки и документы">
                {folders.map((folder) => (
                  <li key={folder.path}>
                    <a className="doc-file-entry doc-folder-entry" href={folder.path}>
                      <span className="doc-file-name">
                        <Folder aria-hidden="true" size={18} strokeWidth={1.75} />
                        <strong>{folder.name}</strong>
                      </span>
                    </a>
                  </li>
                ))}
                {documents.map((document) => {
                  const revision = latest(document);
                  return (
                    <li key={document.id}>
                      <a className="doc-file-entry" href={docPath(document.id)}>
                        <span className="doc-file-name">
                          <Icon name="file" size={18} />
                          <span className="doc-file-label">
                            <strong>{revision.title}</strong>
                            {(searching || !group) && <small>{[categories[document.category][0], ...folderChain(document.folderId, foldersData).map((item) => item.name)].join(' / ')}</small>}
                          </span>
                        </span>
                        <span className="doc-file-version">Версия {revision.rev}</span>
                        <time className="doc-file-date" dateTime={revision.at}>
                          {date(revision.at)}
                        </time>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      }
    />
  );
}

export function DocPage({ id, version, section }: { id?: string; version?: string; section?: string }) {
  const { snapshot } = useWorkspaceView();
  const doc = snapshot.docs.find((item) => item.id === Number(id));
  const revision = doc && (version ? doc.versions.find((item) => item.rev === Number(version)) : latest(doc));

  return doc && revision ? (
    <DocArticle key={doc.id + ':' + revision.rev} doc={doc} version={revision} section={section} />
  ) : (
    <DocLayout
      content={
        <div className="doc-reading">
          <PageTitle
            title="Документ не найден"
            summary="Проверьте адрес или откройте актуальную версию из библиотеки."
          />
          <ActionLink href="#docs">Все документы</ActionLink>
        </div>
      }
    />
  );
}
