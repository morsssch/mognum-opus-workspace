import { useState } from 'react';
import {
  Button,
  DisclosureSummary,
  Fact,
  PageTitle,
  Panel,
  SectionHeader,
  StatusLabel,
  TextLink,
} from '../../shared/ui';
import { useNotice } from '../../shared/ui/Feedback';
import { useWorkspaceView } from '../../entities/workspace';
import { useGithubSync } from '../../features/github-sync';
import { roleLabels } from '../../shared/api/contracts';
import { useAccess } from '../../features/access';
import './connections.css';

const deliveryLabels = { pending: 'В очереди', done: 'Обработано', failed: 'Ошибки' } as const;

function AgentConnection({ access }: { access: ReturnType<typeof useAccess> }) {
  const [busy, setBusy] = useState(false);
  const notify = useNotice();
  return (
    <Panel className="connection-panel" aria-labelledby="connection-agent">
      <SectionHeader id="connection-agent" icon="cable" title="Подключение агента" />
      <p>Вставьте промпт в личный чат агента. В промпте есть ключ доступа к пространству.</p>
      <Button variant="primary" icon="copy" busy={busy} onClick={async () => {
        setBusy(true);
        try {
          await access.copySetup();
        } catch (error) {
          notify(error instanceof Error ? error.message : 'Не удалось скопировать промпт.');
        } finally {
          setBusy(false);
        }
      }}>Скопировать промпт подключения</Button>
      <details className="details connection-settings">
        <DisclosureSummary>Ключи доступа</DisclosureSummary>
        <p>Один личный ключ подходит для всех сценариев. Срок действия — 30 дней.</p>
        <div className="actions">
          <Button icon="key" onClick={access.tokens}>Посмотреть и отозвать</Button>
          <Button onClick={access.newToken}>Выпустить ключ вручную</Button>
        </div>
      </details>
    </Panel>
  );
}

function GithubConnection() {
  const { snapshot, repoUrl, canTech } = useWorkspaceView();
  const github = useGithubSync();
  const { sync, demo, repo, base } = snapshot;
  return (
    <Panel className="connection-panel connection-repository" aria-labelledby="connection-github">
      <SectionHeader id="connection-github" icon="git" title="Связь с GitHub" />
      <StatusLabel tone={!sync.configured ? 'quiet' : sync.last?.errors ? 'warn' : 'good'}>
        {demo
          ? 'Тестовое подключение'
          : !sync.configured
            ? 'Не настроена'
            : sync.last?.errors
              ? 'Есть ошибки сверки'
              : 'Настроена'}
      </StatusLabel>
      <dl className="connection-facts">
        <Fact label="Репозиторий">
          {demo ? (
            <code>{repo}</code>
          ) : (
            <TextLink external href={repoUrl}>
              {repo}
            </TextLink>
          )}
        </Fact>
        <Fact label="Общая ветка">
          <code>{base}</code>
        </Fact>
      </dl>
      <div className="connection-webhooks">
        <h3>Уведомления GitHub</h3>
        {sync.deliveries.length ? (
          <dl className="connection-deliveries">
            {sync.deliveries.map(({ status, count }) => (
              <Fact key={status} label={deliveryLabels[status]}>
                {count}
              </Fact>
            ))}
          </dl>
        ) : (
          <p className="row-meta">Доставок пока нет.</p>
        )}
      </div>
      {canTech && (
        <div className="actions">
          <Button icon="refresh" busy={github.busy} onClick={github.sync}>Сверить GitHub</Button>
        </div>
      )}
    </Panel>
  );
}

function MemberAccess({ access }: { access: ReturnType<typeof useAccess> }) {
  const { snapshot } = useWorkspaceView();
  return (
    <Panel className="connection-panel" aria-labelledby="connection-team">
      <SectionHeader
        id="connection-team"
        icon="team"
        title="Команда"
        action={
          <Button icon="add" onClick={access.addMember}>
            Добавить участника
          </Button>
        }
      />
      <ul className="item-list connection-members">
        {snapshot.people.map((person) => (
          <li key={person.id} className="member-row">
            <div>
              <strong>{person.name}</strong>
              <p className="row-meta">
                {roleLabels[person.role]} · {person.github || 'GitHub не привязан'}
                {!person.active && <StatusLabel tone="bad">доступ закрыт</StatusLabel>}
              </p>
            </div>
            {person.role !== 'owner' && (snapshot.user.role === 'owner' || person.role === 'member') && (
              <details className="details member-settings">
                <DisclosureSummary>Управление</DisclosureSummary>
                <div className="member-actions">
                  <Button variant="quiet" onClick={() => access.editMember(person)}>Изменить</Button>
                  <Button variant="quiet" onClick={() => access.resetMemberPassword(person)}>Сменить пароль</Button>
                  <Button variant="quiet" onClick={() => access.memberAccess(person)}>
                    {person.active ? 'Закрыть доступ' : 'Вернуть доступ'}
                  </Button>
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function ConnectionsPage() {
  const { snapshot, canLead } = useWorkspaceView();
  const access = useAccess();

  return (
    <>
      <PageTitle
        title="Настройки"
        summary="Учётная запись, подключение агентов и связь с GitHub."
      />
      <div className="connections-grid">
        <div className="connections-column">
          <Panel className="connection-panel" aria-labelledby="connection-account">
            <SectionHeader id="connection-account" icon="user" title="Учётная запись" />
            <dl className="connection-facts">
              <Fact label="Имя">{snapshot.user.name}</Fact>
              <Fact label="Логин"><code>{snapshot.user.id}</code></Fact>
            </dl>
            <Button icon="key" onClick={access.password}>Изменить пароль</Button>
          </Panel>
          <GithubConnection />
        </div>
        <div className="connections-column">
          <AgentConnection access={access} />
          {canLead && <MemberAccess access={access} />}
        </div>
      </div>
    </>
  );
}
