import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, fetchSnapshot, HttpError } from '../../shared/api/client';
import type { Session, Snapshot } from '../../shared/api/contracts';
import { errorMessage } from '../../shared/lib/format';
import { useNotice } from '../../shared/ui/Feedback';

interface WorkspaceState {
  snapshot: Snapshot | null;
  session: Session | null;
  error: string | null;
  refresh: () => Promise<Snapshot>;
  login: (credentials: { id: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  expire: () => void;
}

const Workspace = createContext<WorkspaceState | null>(null);

export function WorkspaceProvider({ children, poll = true }: { children: ReactNode; poll?: boolean }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  const etag = useRef<string | null>(null);
  const updateSnapshot = useCallback((next: Awaited<ReturnType<typeof fetchSnapshot>>) => {
    if (!next) return;
    etag.current = next.etag;
    setSnapshot(next.snapshot);
  }, []);
  const refresh = useCallback(async () => {
    const ticket = ++epoch.current;
    const next = await fetchSnapshot();
    if (ticket === epoch.current) updateSnapshot(next);
    return next.snapshot;
  }, [updateSnapshot]);
  const login = useCallback(
    async (input: { id: string; password: string }) => {
      await api('/login', input);
      await refresh();
    },
    [refresh],
  );
  const expire = useCallback(() => {
    epoch.current++;
    etag.current = null;
    setSnapshot(null);
  }, []);
  const logout = useCallback(async () => {
    await api('/logout', {});
    expire();
  }, [expire]);
  useEffect(() => {
    let live = true;
    api('/session')
      .then(async (value) => {
        const initial = value.user ? await fetchSnapshot() : null;
        if (live) {
          updateSnapshot(initial);
          setSession(value);
        }
      })
      .catch((problem) => {
        if (live) setError(errorMessage(problem));
      });
    return () => {
      live = false;
    };
  }, [updateSnapshot]);
  const authenticated = snapshot !== null;
  useEffect(() => {
    if (!authenticated || !poll) return;
    let active = true;
    let inFlight = false;
    const isIdle = () => !document.hidden &&
      !document.querySelector('dialog[open], form[aria-busy=true]') &&
      !document.activeElement?.matches('input,textarea,select,[role=combobox]');
    const refreshIfIdle = async () => {
      if (inFlight || !isIdle()) return;
      const ticket = epoch.current;
      inFlight = true;
      try {
        const next = await fetchSnapshot(etag.current);
        if (active && epoch.current === ticket && isIdle()) updateSnapshot(next);
      } catch (problem) {
        if (active && problem instanceof HttpError && problem.status === 401 && epoch.current === ticket) {
          expire();
        }
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(refreshIfIdle, 15000);
    document.addEventListener('visibilitychange', refreshIfIdle);
    window.addEventListener('online', refreshIfIdle);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfIdle);
      window.removeEventListener('online', refreshIfIdle);
    };
  }, [authenticated, poll, expire, updateSnapshot]);
  return (
    <Workspace.Provider value={{ snapshot, session, error, refresh, login, logout, expire }}>
      {children}
    </Workspace.Provider>
  );
}
export function useWorkspace() {
  const workspace = useContext(Workspace);
  if (!workspace) throw new Error('Workspace provider is required.');
  return workspace;
}

export function useWorkspaceAction() {
  const { refresh, expire } = useWorkspace(),
    notify = useNotice();
  return async <Value,>(
    action: () => Promise<Value>,
    message: string | ((snapshot: Snapshot, value: Value) => string) | null = 'Действие сохранено.',
  ) => {
    try {
      const value = await action();
      const snapshot = await refresh();
      if (message) notify(typeof message === 'function' ? message(snapshot, value) : message);
      return value;
    } catch (problem) {
      if (problem instanceof HttpError) {
        if (problem.status === 401) expire();
        if (problem.status === 409) await refresh().catch(() => {});
      }
      throw problem;
    }
  };
}

export function useWorkspaceView() {
  const { snapshot } = useWorkspace();
  if (!snapshot) throw new Error('Workspace view requires an active session.');
  const userName = (id?: string | null) =>
    id === 'github'
      ? 'GitHub'
      : snapshot.people.find((person) => person.id === id)?.name || id || 'Не назначен';
  const repoUrl = 'https://github.com/' + snapshot.repo.split('/').map(encodeURIComponent).join('/');
  const canLead = ['owner', 'lead'].includes(snapshot.user.role);
  const canRelease = snapshot.personalRelease === true && snapshot.user.scope === 'human' &&
    snapshot.user.id === 'artur' && snapshot.user.role === 'lead' && snapshot.user.github === 'archberg';
  const canTech = ['owner', 'tech'].includes(snapshot.user.role);
  return { snapshot, userName, repoUrl, canLead, canTech, canRelease };
}
