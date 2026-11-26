import { useId, type ReactNode } from 'react';
import { Panel, SectionHeader } from '../../../shared/ui';
import type { IconName } from '../../../shared/ui/Icon';

export function DashboardPanel({
  title,
  icon,
  className = '',
  action,
  children,
}: {
  title: string;
  icon: IconName;
  className?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();

  return (
    <Panel className={`dashboard-panel ${className}`} aria-labelledby={titleId}>
      <SectionHeader id={titleId} icon={icon} title={title} action={action} />
      {children}
    </Panel>
  );
}
