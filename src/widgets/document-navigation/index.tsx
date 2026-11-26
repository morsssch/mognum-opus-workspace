import { Folder, FolderOpen, Folders } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { categories, customFolderPath, docPath, folderChain, folderGroups, libraryPath, latest, orderedDocuments, type FolderGroup, type Location } from '../../entities/document';
import { useWorkspaceView } from '../../entities/workspace';
import type { DocumentFolder, DocumentRecord } from '../../shared/api/contracts';
import { Icon } from '../../shared/ui';

function GroupRow({
  group,
  location,
  browsing,
  onNavigate,
}: {
  group: FolderGroup;
  location: Location;
  browsing: boolean;
  onNavigate: () => void;
}) {
  const { snapshot } = useWorkspaceView();
  const folders = snapshot.docFolders ?? [];
  const activeChain = folderChain(location.folder?.id, folders);
  const [expanded, setExpanded] = useState(true);
  const submenuId = useId();
  const GroupIcon = expanded ? FolderOpen : Folder;
  const isCurrentGroup = location.group?.id === group.id && !location.category;

  return (
    <li>
      <div className="doc-folder-group">
        <button
          type="button"
          className="doc-folder-disclosure"
          aria-expanded={expanded}
          aria-controls={submenuId}
          aria-label={group.name}
          onClick={() => setExpanded((previous) => !previous)}
        >
          <Icon name="chevron" size={18} />
        </button>
        <a
          href={libraryPath(group)}
          aria-current={isCurrentGroup && browsing ? 'page' : undefined}
          onClick={onNavigate}
        >
          <GroupIcon aria-hidden="true" size={18} strokeWidth={1.75} />
          {group.name}
        </a>
      </div>
      <ul id={submenuId} className="doc-subfolders" hidden={!expanded}>
        {group.categories.map((key) => (
          <li key={key}>
            <a
              href={libraryPath(group, key)}
              aria-current={key === location.category && !location.folder ? (browsing ? 'page' : 'location') : undefined}
              onClick={onNavigate}
            >
              <Folder aria-hidden="true" size={18} strokeWidth={1.75} />
              {categories[key][0]}
            </a>
            {folders.some((item) => item.category === key && !item.parentId) && (
              <ul className="doc-nested-folders">
                {folders.filter((item) => item.category === key && !item.parentId).map((item) => (
                  <NestedFolder key={item.id} folder={item} folders={folders} location={location} browsing={browsing}
                    activeIds={activeChain.map((ancestor) => ancestor.id)} onNavigate={onNavigate} />
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </li>
  );
}

function NestedFolder({ folder, folders, location, browsing, activeIds, onNavigate }: {
  folder: DocumentFolder;
  folders: DocumentFolder[];
  location: Location;
  browsing: boolean;
  activeIds: string[];
  onNavigate: () => void;
}) {
  const [override, setOverride] = useState<{ at?: string; expanded: boolean }>();
  const expanded = override && override.at === location.folder?.id ? override.expanded : activeIds.includes(folder.id);
  const id = useId();
  const children = folders.filter((item) => item.parentId === folder.id);
  return (
    <li>
      <div className={children.length ? 'doc-folder-group' : undefined}>
        {children.length > 0 && (
          <button type="button" className="doc-folder-disclosure" aria-label={'Подпапки: ' + folder.name}
            aria-expanded={expanded} aria-controls={id}
            onClick={() => setOverride({ at: location.folder?.id, expanded: !expanded })}>
            <Icon name="chevron" size={16} />
          </button>
        )}
        <a href={customFolderPath(folder.id)} onClick={onNavigate}
          aria-current={folder.id === location.folder?.id ? (browsing ? 'page' : 'location') : undefined}>
          <Folder aria-hidden="true" size={16} /> {folder.name}
        </a>
      </div>
      {children.length > 0 && (
        <ul id={id} className="doc-nested-folders" hidden={!expanded}>
          {children.map((item) => (
            <NestedFolder key={item.id} folder={item} folders={folders} location={location} browsing={browsing}
              activeIds={activeIds} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
    </li>
  );
}

function FolderTree({ location, browsing }: { location: Location; browsing: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const navId = useId();

  function close() {
    setExpanded(false);
  }

  return (
    <aside className="doc-navigation" data-expanded={expanded}>
      <button
        type="button"
        className="doc-nav-toggle"
        aria-expanded={expanded}
        aria-controls={navId}
        onClick={() => setExpanded((previous) => !previous)}
      >
        <Folders aria-hidden="true" size={18} strokeWidth={1.75} />
        Папки
        <Icon name="chevron" size={18} />
      </button>
      <nav id={navId} className="doc-tree" aria-label="Папки документации">
        <a
          className="doc-root"
          href={libraryPath()}
          aria-current={browsing && !location.group ? 'page' : undefined}
          onClick={close}
        >
          <Icon name="book" size={18} />
          Все документы
        </a>
        <ul className="doc-folders">
          {folderGroups.map((group) => (
            <GroupRow
              key={group.id}
              group={group}
              location={location}
              browsing={browsing}
              onNavigate={close}
            />
          ))}
        </ul>
      </nav>
    </aside>
  );
}

export function DocLayout({
  location = {},
  browsing = false,
  content,
  outline,
}: {
  location?: Location;
  browsing?: boolean;
  content: ReactNode;
  outline?: ReactNode;
}) {
  return (
    <div className="docs-container">
      <div className={outline ? 'docs-layout docs-with-outline' : 'docs-layout'}>
        <FolderTree location={location} browsing={browsing} />
        {content}
        {outline}
      </div>
    </div>
  );
}

export function ArticleNeighbors({
  documents,
  current,
}: {
  documents: DocumentRecord[];
  current: DocumentRecord;
}) {
  const ordered = orderedDocuments(documents);
  const index = ordered.findIndex((document) => document.id === current.id);
  const previous = index > 0 ? ordered[index - 1] : undefined;
  const next = ordered[index + 1];

  if (!previous && !next) return null;

  return (
    <nav className="doc-neighbors" aria-label="Соседние документы">
      {previous && (
        <a className="doc-previous" href={docPath(previous.id)}>
          <Icon name="back" size={18} />
          <span>
            <small>Предыдущий документ</small>
            <strong>{latest(previous).title}</strong>
          </span>
        </a>
      )}
      {next && (
        <a className="doc-next" href={docPath(next.id)}>
          <span>
            <small>Следующий документ</small>
            <strong>{latest(next).title}</strong>
          </span>
          <Icon name="arrow" size={18} />
        </a>
      )}
    </nav>
  );
}

export function Breadcrumbs({ location, inArticle = false }: { location: Location; inArticle?: boolean }) {
  const { snapshot } = useWorkspaceView();
  const { group, category, folder } = location;
  const chain = folderChain(folder?.id, snapshot.docFolders ?? []);
  if (!group) return null;
  return (
    <nav className="doc-breadcrumbs" aria-label={inArticle ? 'Путь документа' : 'Путь папки'}>
      <a href={libraryPath()}>Документация</a>
      <Icon name="disclosure" size={18} />
      {category ? <a href={libraryPath(group)}>{group.name}</a> : <span>{group.name}</span>}
      {category && (
        <>
          <Icon name="disclosure" size={18} />
          {inArticle || folder ? (
            <a href={libraryPath(group, category)}>{categories[category][0]}</a>
          ) : (
            <span>{categories[category][0]}</span>
          )}
        </>
      )}
      {chain.map((item) => (
        <span className="doc-crumb" key={item.id}>
          <Icon name="disclosure" size={16} />
          {inArticle || item.id !== folder?.id ? <a href={customFolderPath(item.id)}>{item.name}</a> : <span>{item.name}</span>}
        </span>
      ))}
    </nav>
  );
}
