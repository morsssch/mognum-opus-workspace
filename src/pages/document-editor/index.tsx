import { categories, categoryLocation, documentLocation } from '../../entities/document';
import { useWorkspaceView } from '../../entities/workspace';
import { DocumentEditor } from '../../features/document-editor';
import type { DocumentCategory } from '../../shared/api/contracts';
import { Breadcrumbs, DocLayout } from '../../widgets/document-navigation';

export function EditorPage({ id, query }: { id?: string; query?: string }) {
  const { snapshot } = useWorkspaceView();
  const params = new URLSearchParams(query);
  const requested = params.get('category');
  const category = requested && Object.hasOwn(categories, requested) ? requested as DocumentCategory : undefined;
  const folders = snapshot.docFolders ?? [];
  const folder = folders.find((item) => item.id === params.get('folder') && item.category === category);
  const doc = snapshot.docs.find((item) => item.id === Number(id));
  if ((id !== 'new' && !doc) || (id === 'new' && params.has('folder') && !folder)) {
    return <p>Статья или папка недоступна. <a href="#docs">К документации</a></p>;
  }
  const location = doc ? documentLocation(doc, folders) : { ...categoryLocation(category), folder };
  return (
    <DocLayout location={location} content={
      <section className="doc-reading" aria-label="Редактор статьи">
        <Breadcrumbs location={location} inArticle />
        <DocumentEditor key={doc?.id ?? folder?.id ?? category ?? 'new'} doc={doc} category={category} folder={folder}
          importOnOpen={params.get('import') === '1'} />
      </section>
    } />
  );
}
