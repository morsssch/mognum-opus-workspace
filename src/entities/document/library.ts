import type { DocumentCategory, DocumentFolder, DocumentRecord } from '../../shared/api/contracts';
import { categories, latest } from './model';

export const folderGroups = [
  { id: 'project', name: 'Проект', categories: ['mechanic', 'architecture'] },
  { id: 'team', name: 'Команда', categories: ['guide', 'decision'] },
] as const satisfies readonly { id: string; name: string; categories: readonly DocumentCategory[] }[];

export type FolderGroup = (typeof folderGroups)[number];
export type Location = { group?: FolderGroup; category?: DocumentCategory; folder?: DocumentFolder };
export interface FolderEntry { name: string; path: string }

export const libraryPath = (group?: FolderGroup, category?: DocumentCategory) =>
  group ? '#docs/' + group.id + (category ? '/' + category : '') : '#docs';

export const customFolderPath = (id: string) => '#docs/folder/' + id;

export function categoryLocation(category?: DocumentCategory): Location {
  return { group: folderGroups.find((group) => group.categories.some((key) => key === category)), category };
}

export function folderLocation(groupId?: string, categoryId?: string, folders: readonly DocumentFolder[] = []): Location {
  if (groupId === 'folder') {
    const folder = folders.find((item) => item.id === categoryId);
    return { ...categoryLocation(folder?.category), folder };
  }
  const group = folderGroups.find((item) => item.id === groupId);
  return { group, category: group?.categories.find((item) => item === categoryId) };
}

export function documentLocation(doc: DocumentRecord, folders: readonly DocumentFolder[]): Location {
  return { ...categoryLocation(doc.category), folder: folders.find((item) => item.id === doc.folderId) };
}

export function folderChain(id: string | null | undefined, folders: readonly DocumentFolder[]) {
  const chain: DocumentFolder[] = [];
  const visited = new Set<string>();
  let cursor = folders.find((item) => item.id === id);
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    chain.unshift(cursor);
    const parentId = cursor.parentId;
    cursor = folders.find((item) => item.id === parentId);
  }
  return chain;
}

export function folderEntries(location: Location, folders: readonly DocumentFolder[]): FolderEntry[] {
  const { group, category, folder } = location;
  if (!group) return folderGroups.map((item) => ({ name: item.name, path: libraryPath(item) }));
  if (!category) return group.categories.map((key) => ({ name: categories[key][0], path: libraryPath(group, key) }));
  return folders.filter((item) => item.category === category && item.parentId === (folder?.id ?? null))
    .sort((a,b) => collator.compare(a.name, b.name))
    .map((item) => ({ name: item.name, path: customFolderPath(item.id) }));
}

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const normalize = (value: string) => value.toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();

export function matchingDocuments(documents: DocumentRecord[], location: Location, query: string, folders: readonly DocumentFolder[]) {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  return documents.filter((doc) => {
    if (location.category && doc.category !== location.category) return false;
    if (location.group && !location.group.categories.some((key) => key === doc.category)) return false;
    if (!terms.length) return !location.category || (doc.folderId ?? null) === (location.folder?.id ?? null);
    const path = folderChain(doc.folderId, folders);
    if (location.folder && !path.some((item) => item.id === location.folder?.id)) return false;
    const version = latest(doc);
    const text = normalize([version.title, version.body, categories[doc.category][0], ...path.map((item) => item.name)].join(' '));
    return terms.every((term) => text.includes(term));
  }).sort((a, b) => collator.compare(latest(a).title, latest(b).title));
}

export function orderedDocuments(documents: DocumentRecord[]) {
  return folderGroups.flatMap((group) =>
    group.categories.flatMap((category) => documents.filter((doc) => doc.category === category)),
  );
}
