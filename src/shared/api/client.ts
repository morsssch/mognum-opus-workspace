import type {
  GithubRefreshResult,
  GithubScanResult,
  InboxItem,
  InboxUnseen,
  IssuedToken,
  PersonalReleasePreview,
  PersonalReleaseRun,
  Release,
  Role,
  Session,
  Snapshot,
  Task,
  TaskAction,
  TaskCategory,
  TokenRecord,
} from './contracts';

type JsonPayload = Record<string, unknown>;
interface Reads {
  '/personal-release/status': { run: PersonalReleaseRun | null; pairingId?: string | null };
  '/session': Session;
  '/tokens': TokenRecord[];
}
interface Writes {
  '/personal-release/preview': PersonalReleasePreview;
  '/personal-release/approve': { run: PersonalReleaseRun | null };
  '/personal-release/cancel': { run: PersonalReleaseRun | null };
  '/login': { ok: true };
  '/logout': { ok: true };
  '/members': { id: string; role: Role };
  '/password': { ok: true };
  '/tokens': IssuedToken;
  '/tokens/revoke': { ok: true };
  '/tasks': Task;
  '/task-categories': TaskCategory;
  '/inbox': InboxItem;
  '/inbox/seen': { ok: true; unseen: InboxUnseen };
  '/documents/manage': unknown;
  '/github/reconcile': GithubScanResult;
  '/github/release': Release & { tasks: number[] };
  '/github/refresh': GithubRefreshResult;
  '/github/link': GithubRefreshResult;
}
type WritePath =
  keyof Writes | `/tasks/${number}/${TaskAction}` | `/inbox/${number}/resolve` | `/members/${string}`;
type WriteResult<Path> = Path extends keyof Writes
  ? Writes[Path]
  : Path extends `/tasks/${number}/${TaskAction}`
    ? Task
    : Path extends `/inbox/${number}/resolve`
      ? InboxItem | { id: number; deleted: true }
      : { id: string; active: boolean };

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function api<Path extends keyof Reads>(path: Path): Promise<Reads[Path]>;
export function api<Path extends WritePath>(path: Path, data: JsonPayload): Promise<WriteResult<Path>>;
export async function api(path: string, data?: JsonPayload): Promise<unknown> {
  const response = await fetch(
    '/api' + path,
    data === undefined
      ? undefined
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
  );
  return readJson(response);
}

export function fetchSnapshot(): Promise<{ snapshot: Snapshot; etag: string | null }>;
export function fetchSnapshot(etag: string | null): Promise<{ snapshot: Snapshot; etag: string | null } | null>;
export async function fetchSnapshot(etag?: string | null) {
  const response = await fetch('/api/state', etag ? { headers: { 'If-None-Match': etag } } : undefined);
  if (etag && response.status === 304) return null;
  return { snapshot: await readJson<Snapshot>(response), etag: response.headers.get('ETag') };
}

async function readJson<T>(response: Response): Promise<T> {
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    if (response.ok) throw new Error('Сервер прислал некорректный ответ.');
  }
  if (!response.ok) {
    const message =
      result !== null && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error
        : 'Не удалось выполнить действие.';
    throw new HttpError(message, response.status);
  }
  return result as T;
}
