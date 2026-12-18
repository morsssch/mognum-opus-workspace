import { useEffect, useLayoutEffect } from 'react';
import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { Feedback, DialogProvider } from '../shared/ui/Feedback';
import { useRoute } from '../shared/lib/router';
import { restoreAccent } from '../shared/lib/accent';
import type { Route } from '../shared/lib/router';
import { WorkspaceProvider, useWorkspace } from '../entities/workspace/index';
import { Shell } from '../widgets/shell/index';
import { HomePage } from '../pages/home/index';
import { BoardPage } from '../pages/board/index';
import { TaskPage } from '../pages/task/index';
import { ReviewPage } from '../pages/review/index';
import { ReleasePage } from '../pages/release/index';
import { DocsPage, DocPage } from '../pages/documentation/index';
import { HistoryPage } from '../pages/history/index';
import { InboxPage } from '../pages/inbox/index';
import { ConnectionsPage } from '../pages/connections/index';
import { LoginPage } from '../pages/login/index';
import { EditorPage } from '../pages/document-editor/index';
import { clearDocumentDrafts } from '../features/document-editor/index';
import './styles/index.css';

interface ScreenProps {
  id?: string;
  version?: string;
  section?: string;
  query?: string;
}

const pages: Readonly<Partial<Record<string, ComponentType<ScreenProps>>>> = {
  home: HomePage,
  board: BoardPage,
  task: TaskPage,
  review: ReviewPage,
  release: ReleasePage,
  docs: DocsPage,
  doc: DocPage,
  write: EditorPage,
  history: HistoryPage,
  proposals: InboxPage,
  inbox: InboxPage,
  connect: ConnectionsPage,
};

function Screen({ route }: { route: Route }) {
  const { snapshot, error, session } = useWorkspace();
  const userId = snapshot?.user.id;
  const authenticated = snapshot !== null;
  useEffect(() => {
    if (!userId) clearDocumentDrafts();
  }, [userId]);
  useLayoutEffect(() => {
    if (route.section) return;
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [route.path, route.section, authenticated]);
  if (error)
    return (
      <main id="main">
        <h1>Пространство недоступно</h1>
        <p>{error}</p>
      </main>
    );
  if (!session)
    return (
      <main id="main" className="loading">
        <p>Открываем пространство…</p>
      </main>
    );
  if (!snapshot) return <LoginPage />;
  const Page = (Object.hasOwn(pages, route.page) && pages[route.page]) || HomePage;
  return (
    <DialogProvider routeKey={route.path}>
      <Shell route={route} onLogout={clearDocumentDrafts}>
        <Page
          key={route.page === 'board' ? route.id || 'all' : route.page === 'release' ? route.path : route.page}
          id={route.id}
          version={route.version}
          section={route.section}
          query={route.query}
        />
      </Shell>
    </DialogProvider>
  );
}
function App() {
  const route = useRoute();
  return (
    <Feedback>
      <WorkspaceProvider poll={route.page !== 'write'}>
        <Screen route={route} />
      </WorkspaceProvider>
    </Feedback>
  );
}
document.querySelector('.skip')?.addEventListener('click', (event) => {
  event.preventDefault();
  const main = document.getElementById('main');
  main?.setAttribute('tabindex', '-1');
  main?.focus();
});
const root = document.getElementById('app');
if (!root) throw new Error('React mount point is missing.');
restoreAccent();
createRoot(root).render(<App />);
