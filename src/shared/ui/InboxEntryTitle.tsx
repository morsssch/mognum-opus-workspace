import type { ReactNode } from 'react';

export function InboxEntryTitle({ children, unread }: { children: ReactNode; unread?: boolean }) {
  return (
    <strong className="inbox-entry-title">
      {children}
      {unread && <>
        <span className="inbox-unread-dot" aria-hidden="true" />
        <span className="sr-only">Непросмотрено. </span>
      </>}
    </strong>
  );
}
