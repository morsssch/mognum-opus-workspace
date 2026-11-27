import type { InboxItem, InboxNotificationKind } from '../../shared/api/contracts';
import { api } from '../../shared/api/client';
import { Area } from '../../shared/ui';
import { useDialog } from '../../shared/ui/Feedback';
import { useWorkspaceAction, useWorkspaceView } from '../../entities/workspace';

export function useMarkInboxSeen() {
  const { snapshot } = useWorkspaceView();
  const run = useWorkspaceAction();
  return (kind: InboxNotificationKind, id: string | number) => {
    const refs = kind === 'review' ? snapshot.unseenReviews : snapshot.unseen.refs;
    const item = refs.find(entry => entry.kind === kind && entry.id === String(id));
    if (item) void run(() => api('/inbox/seen', { items:[item] }), null).catch(() => {});
  };
}

export function useInboxDecisions(item: Extract<InboxItem, { type: 'document' }> | null) {
  const { show } = useDialog();
  const run = useWorkspaceAction();
  function resolve(action: 'accept' | 'reject' | 'share', note?: string) {
    if (!item) return;
    const message = {
      accept: 'Версия опубликована.',
      reject: 'Предложение отклонено.',
      share: 'Черновик передан.',
    }[action];
    return run(() => api(`/inbox/${item.id}/resolve`, { action, note }), message);
  }
  return {
    share: () => show({
      title: 'Передать правку на утверждение',
      children: <p>Черновик увидят участники, которые могут утвердить эту правку.</p>,
      submitLabel: 'Передать',
      onSubmit: () => resolve('share'),
    }),
    accept: () => show({
      title: 'Опубликовать версию',
      submitLabel: 'Утвердить и опубликовать',
      children: <p>Версия появится в документации и станет доступна команде.</p>,
      onSubmit: () => resolve('accept'),
    }),
    reject: () => show({
      title: 'Отклонить правку',
      dangerLabel: 'Отклонить',
      children: <Area name="note" label="Комментарий к отклонению" required={false} maxLength={4000} />,
      onDanger: (data) => resolve('reject', data.note),
    }),
  };
}
