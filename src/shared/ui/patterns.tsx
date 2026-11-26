import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { ExternalLink } from './ExternalLink';

type TextLinkProps = ComponentPropsWithoutRef<'a'> & {
  icon?: IconName;
  external?: boolean;
};

export function TextLink({ className = '', icon, external = false, children, ...props }: TextLinkProps) {
  const Link = external ? ExternalLink : 'a';

  return (
    <Link className={`text-link ${className}`} {...props}>
      {children}
      <Icon name={icon ?? (external ? 'external' : 'arrow')} size={18} />
    </Link>
  );
}

export function SectionHeader({
  id,
  icon,
  title,
  action,
}: {
  id?: string;
  icon: IconName;
  title: string;
  action?: ReactNode;
}) {
  return (
    <header className="section-header">
      <h2 id={id}>
        <Icon name={icon} size={20} />
        {title}
      </h2>
      {action}
    </header>
  );
}

export function LinkedRow({
  href,
  title,
  meta,
  aside,
}: {
  href: string;
  title: string;
  meta?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <li>
      <a className="linked-row" href={href}>
        <span className="linked-row-main">
          <strong>{title}</strong>
          {meta && <span className="row-meta">{meta}</span>}
        </span>
        {aside && <span className="linked-row-aside">{aside}</span>}
        <Icon name="disclosure" size={18} />
      </a>
    </li>
  );
}
