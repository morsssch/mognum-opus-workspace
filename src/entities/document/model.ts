import type { DocumentCategory, DocumentRecord, DocumentVersion } from '../../shared/api/contracts';

export const categories = {
  mechanic: ['Игра и механики', 'Что видит игрок и как работают правила игры.'],
  architecture: ['Архитектура', 'Из чего состоит проект и где проходят границы модулей.'],
  guide: ['Правила команды', 'Как брать задачи, проверять и передавать результат.'],
  decision: ['Решения', 'Почему команда выбрала конкретный вариант.'],
} satisfies Record<DocumentCategory, readonly [label: string, description: string]>;

export const docPath = (id: number | string, rev?: number | string, section?: string) =>
  '#doc/' + id + (rev ? '/' + rev : '') + (section ? '/' + section : '');
export function latest(doc: DocumentRecord): DocumentVersion {
  const version = doc.versions.at(-1);
  if (!version) throw new Error('У документа нет утверждённой версии.');
  return version;
}
