import { latest } from '../../entities/document';
import type { DocumentCategory, DocumentRecord } from '../../shared/api/contracts';
import { requestId } from '../../shared/lib/format';

type Draft = ReturnType<typeof fresh>;
const drafts = new Map<string, Draft>();

export function clearDocumentDrafts() {
  drafts.clear();
}

export function draftKey(repo: string, userId: string, documentId?: number, destination?: string) {
  return 'mognum:document-draft:' + JSON.stringify([repo, userId, documentId ?? (destination ? 'new:' + destination : 'new')]);
}

export function fresh(document?: DocumentRecord, category?: DocumentCategory) {
  const version = document && latest(document);
  return {
    title: version?.title ?? '',
    body: version?.body ?? '',
    reason: '',
    taskId: '',
    category: document?.category ?? category ?? 'mechanic',
    baseRev: version?.rev ?? 0,
    requestId: requestId(),
  };
}

export function restoreDraft(key: string): Draft | undefined {
  if (drafts.has(key)) return drafts.get(key);
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (data && ['title', 'body', 'reason', 'taskId', 'category', 'requestId'].every(
      (field) => typeof data[field] === 'string',
    ) && Number.isSafeInteger(data.baseRev) && data.baseRev >= 0) return data;
  } catch {}
}

export function saveDraft(key: string, draft: Draft) {
  drafts.set(key, draft);
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(key: string) {
  drafts.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {}
}
