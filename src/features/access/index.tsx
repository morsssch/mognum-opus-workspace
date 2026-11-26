import { roleLabels, type Member, type TokenRecord } from '../../shared/api/contracts';
import { errorMessage } from '../../shared/lib/format';
import { useEffect, useState } from 'react';
import { api } from '../../shared/api/client';
import { Button, Empty, Field, Select } from '../../shared/ui/index';
import { useCopy, useDialog, useNotice } from '../../shared/ui/Feedback';
import { useWorkspaceAction, useWorkspaceView } from '../../entities/workspace/index';

function Keys() {
  const [keys, setKeys] = useState<TokenRecord[] | null>(null),
    [pending, setPending] = useState<string | null>(null),
    [error, setError] = useState('');
  const notify = useNotice();
  useEffect(() => {
    let live = true;
    api('/tokens')
      .then((value) => {
        if (live) setKeys(value);
      })
      .catch((problem) => {
        if (live) setError(errorMessage(problem));
      });
    return () => {
      live = false;
    };
  }, []);
  async function revoke(id: string) {
    setPending(id);
    setError('');
    try {
      await api('/tokens/revoke', { id });
      setKeys((items) => items?.filter((item) => item.id !== id) ?? null);
      notify('Ключ отозван.');
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setPending(null);
    }
  }
  return (
    <div className="item-list">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {keys?.length ? (
        keys.map((key) => (
          <div className="group" key={key.id}>
            <p>
              {key.label}
            </p>
            <Button
              variant="danger"
              busy={pending === key.id}
              disabled={!!pending}
              onClick={() => revoke(key.id)}
            >
              Отозвать
            </Button>
          </div>
        ))
      ) : (
        <Empty>{keys ? 'Активных ключей пока нет.' : 'Проверяем ключи…'}</Empty>
      )}
    </div>
  );
}
export function useAccess() {
  const { show } = useDialog(),
    run = useWorkspaceAction(),
    copy = useCopy(),
    { snapshot } = useWorkspaceView();
  const assignableRoles = Object.entries(roleLabels).filter(([role]) =>
    role === 'member' || (snapshot.user.role === 'owner' && role !== 'owner'),
  );
  return {
    copySetup: async () => {
      const result = await api('/tokens', { label:'Подключение по промпту' });
      await copy([
        'Подключи этот клиент к рабочему пространству MOGNUM OPUS. Сначала коротко объясни, что будешь менять.',
        'Найди поддерживаемый текущим клиентом способ добавить MCP-сервер с транспортом Streamable HTTP.',
        'Имя сервера: mognum-opus.',
        `Адрес: ${result.endpoint}`,
        `Bearer-ключ: ${result.token}`,
        'Храни ключ в поддерживаемом хранилище секретов или переменной окружения. Не включай его в файлы проекта, ответы, логи и коммиты.',
        'Проверь подключение чтением списка назначенных задач. Если нужно переоткрыть чат или выполнить шаг вручную, сообщи об этом.',
        'Перед каждым действием в пространстве сообщай, что собираешься делать, затем сообщай результат.',
        'Через MCP читай пространство и отправляй предложения задач или документации. После подтверждённого человеческого ревью текущего PR можешь отправить личный черновик отчёта во входящие. Чтобы взять или вернуть задачу, попроси меня открыть её карточку, прочитать и выполнить действие лично. Решение ревью и настройки аккаунта оставь человеку.',
      ].join('\n'));
    },
    editMember: (person: Member) => show({
      title: 'Настройки участника',
      submitLabel: 'Сохранить',
      children: (
        <>
          <Field name="name" label="Имя" defaultValue={person.name} maxLength={90} />
          <Field name="github" label="Логин на GitHub" defaultValue={person.github ?? ''} maxLength={39} required={false} />
          {snapshot.user.role === 'owner' && <Select name="role" label="Роль" options={assignableRoles} defaultValue={person.role} />}
        </>
      ),
      onSubmit: (data) => run(() => api(`/members/${person.id}`, data), 'Настройки сохранены.'),
    }),
    resetMemberPassword: (person: Member) => show({
      title: 'Задать новый пароль',
      submitLabel: 'Сменить пароль',
      children: (
        <>
          <p>{person.name}. После смены пароля сессии и ключи участника будут отозваны.</p>
          <Field name="password" label="Новый пароль" type="password" autoComplete="new-password" minLength={10} maxLength={200} />
        </>
      ),
      onSubmit: (data) => run(() => api(`/members/${person.id}`, data), 'Пароль изменён.'),
    }),
    newToken: () =>
      show({
        title: 'Подключить агента',
        submitLabel: 'Выпустить ключ',
        children: (
          <>
            <p>Личный ключ подходит для разработки, ревью и документации.</p>
            <Field name="label" label="Название подключения" required={false} maxLength={90} />
          </>
        ),
        onSubmit: async (data) => {
          const result = await api('/tokens', data);
          return () =>
            show({
              title: 'Скопируйте ключ',
              children: (
                <>
                  <p>{result.endpoint}</p>
                  <p className="info">
                    Ключ показан один раз. Добавьте его в настройки клиента как Bearer token.
                  </p>
                  <Field label="Ключ" required={false} readOnly value={result.token} />
                  <Button variant="primary" icon="copy" onClick={() => copy(result.token)}>
                    Скопировать ключ
                  </Button>
                </>
              ),
            });
        },
      }),
    tokens: () => show({ title: 'Ключи доступа', children: <Keys /> }),
    password: () =>
      show({
        title: 'Изменить пароль',
        submitLabel: 'Изменить пароль',
        children: (
          <>
            <Field name="current" label="Текущий пароль" type="password" autoComplete="current-password" maxLength={200} />
            <Field name="password" label="Новый пароль" type="password" autoComplete="new-password" minLength={10} maxLength={200} />
          </>
        ),
        onSubmit: (data) => run(() => api('/password', data)),
      }),
    memberAccess: (person: Member) => {
      const action = person.active ? 'Закрыть доступ' : 'Вернуть доступ';
      show({
        title: action,
        submitLabel: action,
        children: (
          <p>
            {person.name}.{' '}
            {person.active
              ? 'Сессии и ключи участника будут отозваны.'
              : 'Участник снова сможет войти и выпустить новый ключ.'}
          </p>
        ),
        onSubmit: () => run(() => api(`/members/${person.id}`, { active: !person.active })),
      });
    },
    addMember: () =>
      show({
        title: 'Добавить участника',
        submitLabel: 'Добавить участника',
        children: (
          <>
            <Field name="id" label="Логин латиницей" pattern="[a-z0-9][a-z0-9\-]{1,29}" minLength={2} maxLength={30} autoComplete="off" />
            <Field name="name" label="Имя" maxLength={90} />
            <Field name="github" label="Логин на GitHub" maxLength={39} required={false} />
            <Field name="password" label="Временный пароль" type="password" minLength={10} maxLength={200} autoComplete="new-password" />
            {snapshot.user.role === 'owner' && (
              <Select name="role" label="Роль" options={assignableRoles} defaultValue="member" />
            )}
          </>
        ),
        onSubmit: (data) => run(() => api('/members', data)),
      }),
  };
}
