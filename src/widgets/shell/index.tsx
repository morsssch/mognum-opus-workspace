import { roleLabels } from '../../shared/api/contracts';
import { useEffect, useState, type ReactNode } from 'react';
import { Brand, Button, Icon } from '../../shared/ui/index';
import { useNotice } from '../../shared/ui/Feedback';
import type { IconName } from '../../shared/ui/Icon';
import { syncDate } from '../../shared/lib/format';
import { navigate, type Route } from '../../shared/lib/router';
import { Avatar } from '../../entities/task/index';
import { useWorkspace, useWorkspaceView } from '../../entities/workspace/index';

import { GithubRefresh, useGithubSync } from '../../features/github-sync/index';

const sections = [
  ['home', 'Главная', 'home'],
  ['board', 'Задачи', 'board'],
  ['review', 'Ревью', 'review'],
  ['release', 'Выпуск', 'package'],
  ['docs', 'Документация', 'book'],
  ['history', 'История игры', 'history'],
  ['inbox', 'Входящие', 'inbox'],
  ['connect', 'Настройки', 'settings'],
] satisfies readonly [string, string, IconName][];

type ShellProps = { route: Route; children: ReactNode; onLogout: () => void };

export function Shell({ route, children, onLogout }: ShellProps) {
  const [menu, setMenu] = useState(false),
    [leaving, setLeaving] = useState(false);
  const { snapshot, canRelease } = useWorkspaceView(),
    { logout } = useWorkspace(),
    notify = useNotice(),
    github = useGithubSync();
  const page = route.page;
  const active = page === 'proposals' ? 'inbox' : page === 'task' ? 'board' : ['doc', 'write'].includes(page) ? 'docs' : page;
  const lastSync = snapshot.sync.last;
  const syncMeta = (
    <p className={lastSync?.errors ? 'nav-meta is-partial' : 'nav-meta'}>
      {snapshot.sync.configured ? (
        lastSync ? (
          <>
            Синхронизация Github: <time dateTime={lastSync.at}>{syncDate(lastSync.at)}</time>
            {lastSync.errors > 0 && <span className="sync-partial">Часть запросов не прошла</span>}
          </>
        ) : (
          'GitHub ещё не сверялся'
        )
      ) : (
        'GitHub не подключён'
      )}
    </p>
  );
  useEffect(() => {
    setMenu(false);
  }, [route.path]);
  async function signOut() {
    setLeaving(true);
    try {
      await logout();
      onLogout();
      navigate('home');
    } catch (problem) {
      notify(problem instanceof Error ? problem.message : 'Не удалось выйти.');
    } finally {
      setLeaving(false);
    }
  }
  return (
    <div className={'shell' + (menu ? ' menu-open' : '')}>
      <header className="mobile-bar">
        <div className="mobile-brand">
          <Brand />
          {syncMeta}
        </div>
        <Button
          icon={menu ? 'close' : 'menu'}
          aria-controls="section-nav"
          aria-expanded={menu}
          onClick={() => setMenu((value) => !value)}
        >
          {menu ? 'Закрыть разделы' : 'Разделы'}
        </Button>
      </header>
      <aside id="section-nav" className="sidebar">
        <div className="sidebar-brand">
          <Brand />
          {syncMeta}
        </div>
        <nav aria-label="Разделы">
          {sections.map(([id, label, icon]) => {
            if (id === 'release' && !canRelease) return null;
            const pending = id === 'inbox' ? snapshot.unseen.all : id === 'review' ? snapshot.unseenReviews.length : 0;
            return (
              <a
                key={id}
                href={'#' + id}
                aria-current={active === id ? 'page' : undefined}
                onClick={() => setMenu(false)}
              >
                <span>
                  {label}
                  {pending > 0 && (
                    <span className="nav-count nav-unseen">
                      <span aria-hidden="true">{pending > 99 ? '99+' : pending}</span>
                      <span className="sr-only">Не просмотрено: {pending}</span>
                    </span>
                  )}
                </span>
                <Icon name={icon} />
              </a>
            );
          })}
        </nav>
        <div className="sidebar-end">
          <div className="account-row">
            <div className="account">
              <Avatar name={snapshot.user.name} />
              <span>
                <strong>{snapshot.user.name}</strong>
                <small>{roleLabels[snapshot.user.role]}</small>
              </span>
            </div>
            {snapshot.sync.configured && <GithubRefresh github={github} />}
          </div>
          <Button variant="quiet" icon="exit" busy={leaving} onClick={signOut}>
            Выйти
          </Button>
        </div>
      </aside>
      <main id="main" tabIndex={-1} className="workspace-main">
        {children}
      </main>
    </div>
  );
}
