import type { InboxItem, Role, Snapshot, User } from '../../shared/api/contracts';
import type { StatusTone } from '../../shared/ui';

export const proposalStates = {
  pending: ['На рассмотрении', 'pending'],
  accepted: ['Принято', 'good'],
  rejected: ['Отклонено', 'quiet'],
} satisfies Record<InboxItem['state'], readonly [string, StatusTone]>;

export function canPublishDocument(item: Extract<InboxItem,{type:'document'}>, role: Role) {
  const lead = role === 'owner' || role === 'lead';
  const tech = role === 'owner' || role === 'tech';
  return item.category === 'guide' || item.category === 'architecture' ? tech : lead || tech;
}

export function canDecideProposal(item: InboxItem, user: User) {
  if (item.type !== 'document') return item.by === user.id;
  return (item.by === user.id || !!item.shared) && canPublishDocument(item,user.role);
}

export function inboxForMember({ inbox, user }: Pick<Snapshot, 'inbox' | 'user'>) {
  return {
    pending: inbox.filter(
      (item) =>
        item.state === 'pending' &&
        (canDecideProposal(item, user) || item.by === user.id),
    ),
    decisions: inbox.filter(
      (item) => item.state !== 'pending' && (item.by === user.id || item.resolvedBy === user.id),
    ),
  };
}
