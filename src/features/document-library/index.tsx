import { categories, customFolderPath, folderChain, libraryPath, type Location } from '../../entities/document';
import { useWorkspaceAction, useWorkspaceView } from '../../entities/workspace';
import { api } from '../../shared/api/client';
import type { DocumentCategory, DocumentRecord } from '../../shared/api/contracts';
import { Field, Select } from '../../shared/ui';
import { useCopy, useDialog } from '../../shared/ui/Feedback';
import { navigate } from '../../shared/lib/router';

export function useDocumentLibrary() {
  const { snapshot, canLead, canTech } = useWorkspaceView();
  const run = useWorkspaceAction();
  const copy = useCopy();
  const { show } = useDialog();
  const folders = snapshot.docFolders ?? [];

  function destinations(category: DocumentCategory, exclude?: string) {
    return [
      ['', categories[category][0]] as const,
      ...folders.filter((item) => item.category === category)
        .map((item) => folderChain(item.id, folders))
        .filter((chain) => !chain.some((item) => item.id === exclude))
        .map((chain) => [chain.at(-1)?.id ?? '', chain.map((item) => item.name).join(' / ')] as const)
        .sort((a,b) => a[1].localeCompare(b[1], 'ru')),
    ];
  }

  function editFolder(location: Location, edit = false) {
    if (!location.category) return;
    const category = location.category;
    const folder = edit ? location.folder : undefined;
    show({
      title: folder ? 'Изменить папку' : 'Новая папка',
      children: (
        <>
          <Field name="name" label="Название папки" defaultValue={folder?.name} maxLength={80} />
          <Select name="parentId" label="В папке" options={destinations(category, folder?.id)}
            defaultValue={folder ? folder.parentId ?? '' : location.folder?.id ?? ''} />
        </>
      ),
      submitLabel: folder ? 'Сохранить' : 'Создать папку',
      onSubmit: async (data) => {
        const result = await run(() => api('/documents/manage', {
          ...data, action:folder ? 'edit-folder' : 'create-folder', category, folderId:folder?.id,
        }), folder ? 'Папка обновлена.' : 'Папка создана.');
        if (!folder && result && typeof result === 'object' && 'id' in result && typeof result.id === 'string') {
          const path = customFolderPath(result.id);
          return () => navigate(path);
        }
      },
    });
  }

  function removeFolder(location: Location) {
    const folder = location.folder;
    if (!folder) return;
    show({
      title: 'Удалить пустую папку',
      children: <p>{folder.name}</p>,
      submitLabel: 'Удалить папку',
      onSubmit: async () => {
        await run(() => api('/documents/manage', { action:'remove-folder', folderId:folder.id }), 'Папка удалена.');
        return () => navigate(folder.parentId ? customFolderPath(folder.parentId) : libraryPath(location.group, location.category));
      },
    });
  }

  function moveDocument(doc: DocumentRecord) {
    show({
      title: 'Переместить статью',
      children: <Select name="parentId" label="В папку" options={destinations(doc.category)} defaultValue={doc.folderId ?? ''} />,
      submitLabel: 'Переместить',
      onSubmit: async (data) => {
        await run(() => api('/documents/manage', { ...data, action:'move-document', documentId:doc.id }), 'Статья перемещена.');
      },
    });
  }

  function copyAgentPrompt(location: Location, doc?: DocumentRecord) {
    const target = doc ? 'Проверь и дополни статью ID ' + doc.id + '.' : 'Подготовь новую статью.';
    const folder = location.folder ? ' Папка ID ' + location.folder.id + '.' : '';
    const category = location.category ? ' Раздел ' + location.category + '.' : '';
    return copy(target + category + folder + '\nЧерез MCP вызови get_project_context. Для правки прочитай текущую версию через get_document. Согласуй содержание и отправь его как черновик через propose_document_change с актуальным baseRev и новым requestId. Для новой статьи укажи category и, если задана, folderId. Публикацию подтвердит участник во входящих.');
  }

  return { canOrganize: canLead || canTech, editFolder, removeFolder, moveDocument, copyAgentPrompt };
}
