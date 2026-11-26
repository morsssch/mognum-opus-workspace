import { useSyncExternalStore } from 'react';

export const navigate = (path: string) => {
  location.hash = path;
};

export function replaceRoute(path: string) {
  if (location.hash === path) return;
  history.replaceState(history.state, '', path);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};
const snapshot = () => location.hash;
export interface Route {
  page: string;
  id?: string;
  version?: string;
  section?: string;
  path: string;
  query: string;
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, snapshot);
  const [path = '', query = ''] = hash.split('?', 2);
  const [page, id, version, section] = path.slice(1).split('/');
  return { page: page || 'home', id, version, section, path, query };
}
