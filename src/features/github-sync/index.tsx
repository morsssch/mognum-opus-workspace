import type { Task } from '../../shared/api/contracts';
import { errorMessage } from '../../shared/lib/format';
import { useRef, useState } from 'react';
import { api } from '../../shared/api/client';
import { Button, Field, Area } from '../../shared/ui/index';
import { useDialog, useNotice } from '../../shared/ui/Feedback';
import { useWorkspaceAction } from '../../entities/workspace/index';

interface RefreshProps {
  github: Pick<ReturnType<typeof useGithubSync>, 'sync' | 'busy'>;
  label?: string;
  variant?: 'quiet' | 'secondary';
}

export function GithubRefresh({ github, label = 'Обновить данные GitHub', variant = 'quiet' }: RefreshProps) {
  return (
    <Button
      className="github-refresh"
      iconOnly
      icon="refresh"
      variant={variant}
      aria-label={label}
      title={label}
      busy={github.busy}
      onClick={github.sync}
    />
  );
}

export function useGithubSync(task?: Task) {
  const run = useWorkspaceAction(),
    notify = useNotice(),
    { show } = useDialog();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  async function sync() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const number = task?.pr?.number;
      if (number !== undefined) {
        const result = await run(() => api('/github/refresh', { number }), null);
        notify(
          'problem' in result && typeof result.problem === 'string' ? result.problem : 'Сверка завершена.',
        );
      } else {
        await run(() => api('/github/reconcile', {}), (state, result) => {
          if (result.mode === 'offline') return 'Интеграция GitHub ещё не настроена.';
          if (task) {
            const linked = state.tasks.find((item) => item.id === task.id)?.pr;
            if (linked) return `К задаче привязан PR #${linked.number}.`;
            if (!result.errors) return 'PR для этой задачи не найден. Проверьте, что агент открыл его и указал номер задачи в описании.';
          }
          return result.errors
            ? 'Не все данные GitHub удалось сверить. Повторите обновление позже.'
            : 'Сверка завершена.';
        });
      }
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function manual() {
    if (!task) return;
    show({
      title: 'Исправить привязку PR',
      children: (
        <>
          <p className="muted">Укажите PR из текущей рабочей ветки. Если у задачи уже есть привязка, новый PR заменит её.</p>
          <Field name="number" label="Номер PR" type="number" min={1} step={1} defaultValue={task.pr?.number} />
          <Area name="reason" label="Комментарий к привязке" required={false} rows={3} maxLength={3000} />
        </>
      ),
      submitLabel: 'Проверить и привязать',
      onSubmit: (data) => run(() => api('/github/link', { ...data, taskId: task.id })),
    });
  }
  function release() {
    show({
      title: 'Подтвердить релиз',
      children: <Field name="tag" label="Тег GitHub, например v0.1.0" />,
      submitLabel: 'Сверить релиз',
      onSubmit: (data) => run(() => api('/github/release', data)),
    });
  }
  return { sync, busy, manual, release };
}
