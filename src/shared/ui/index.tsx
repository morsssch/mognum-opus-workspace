import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';
export { ExternalLink } from './ExternalLink';
export { Icon } from './Icon';
export { Brand } from './Brand';
export { Select } from './Select';
export { LinkedRow, SectionHeader, TextLink } from './patterns';
export { Markdown } from './Markdown';

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'filter';
interface ButtonProps extends ComponentPropsWithoutRef<'button'> {
  variant?: ButtonVariant;
  icon?: IconName;
  busy?: boolean;
  iconOnly?: boolean;
}

export function Button({
  variant = 'secondary',
  icon,
  children,
  className = '',
  busy = false,
  iconOnly = false,
  disabled = false,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`btn ${variant} ${iconOnly ? 'icon-only' : ''} ${className}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      data-pending={busy || undefined}
      {...props}
    >
      {children && <span>{children}</span>}
      {icon && <Icon name={icon} size={18} />}
    </button>
  );
}
interface ActionLinkProps extends ComponentPropsWithoutRef<'a'> {
  variant?: ButtonVariant;
  icon?: IconName;
}

export function ActionLink({
  variant = 'secondary',
  icon,
  children,
  className = '',
  ...props
}: ActionLinkProps) {
  return (
    <a className={`btn ${variant} ${className}`} {...props}>
      <span>{children}</span>
      {icon && <Icon name={icon} size={18} />}
    </a>
  );
}
const statusIcons = {
  quiet: 'neutral',
  pending: 'pending',
  cyan: 'progress',
  warn: 'warning',
  bad: 'problem',
  good: 'success',
  priority: 'priority',
} as const;

export type StatusTone = keyof typeof statusIcons;

export function StatusLabel({
  tone = 'quiet',
  icon,
  children,
}: {
  tone?: StatusTone;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <span className={`status-label ${tone}`}>
      <Icon name={icon ?? statusIcons[tone]} size={18} />
      <span>{children}</span>
    </span>
  );
}

export function DisclosureSummary({ children }: { children: ReactNode }) {
  return (
    <summary>
      <Icon name="disclosure" size={18} className="disclosure-icon" />
      {children}
    </summary>
  );
}
export const Panel = ({ children, className = '', ...props }: ComponentPropsWithoutRef<'section'>) => (
  <section className={`panel ${className}`} {...props}>
    {children}
  </section>
);
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
export const Notice = ({ children }: { children: ReactNode }) => <div className="notice">{children}</div>;
interface PageTitleProps {
  title: ReactNode;
  summary?: ReactNode;
  action?: ReactNode;
}

export function PageTitle({ title, summary, action }: PageTitleProps) {
  return (
    <header className="intro">
      <div>
        <h1>{title}</h1>
        {summary && <p>{summary}</p>}
      </div>
      {action}
    </header>
  );
}
export const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);
type FieldProps = ComponentPropsWithoutRef<'input'> & { label: string; floatingLabel?: boolean };
export function Field({
  label,
  type = 'text',
  maxLength = 180,
  required = true,
  floatingLabel = true,
  ...props
}: FieldProps) {
  const floating = floatingLabel && ['text', 'password', 'email', 'number', 'url'].includes(type);
  return (
    <label className={`field ${floating ? 'floating' : ''}`}>
      <input
        type={type}
        maxLength={type === 'date' ? undefined : maxLength}
        placeholder={floating ? ' ' : undefined}
        required={required}
        {...props}
      />
      <span className="field-label">{label}</span>
    </label>
  );
}
type AreaProps = ComponentPropsWithoutRef<'textarea'> & { label: string };
export function Area({ label, maxLength = 8000, required = true, ...props }: AreaProps) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <textarea maxLength={maxLength} required={required} {...props} />
    </label>
  );
}
export function Tick({ children, ...props }: ComponentPropsWithoutRef<'input'>) {
  return (
    <label className="tick">
      <input type="checkbox" {...props} />
      {children}
    </label>
  );
}
type SearchProps = Pick<ComponentPropsWithoutRef<'input'>, 'placeholder' | 'value' | 'onChange'> & {
  label: string;
};
export function Search({ label, placeholder, value, onChange }: SearchProps) {
  return (
    <label className="search">
      <Icon name="search" size={18} />
      <input type="search" aria-label={label} placeholder={placeholder} value={value} onChange={onChange} />
    </label>
  );
}
interface SegmentedProps<Value extends string> {
  label: string;
  items: readonly (readonly [Value, string, IconName?])[];
  value: Value;
  onChange: (value: Value) => void;
  className?: string;
}

export function Segmented<Value extends string>({
  label,
  items,
  value,
  onChange,
  className = '',
}: SegmentedProps<Value>) {
  return (
    <div className={`segmented ${className}`} role="group" aria-label={label}>
      {items.map(([key, title, icon]) => (
        <Button
          key={key}
          variant="filter"
          icon={icon}
          iconOnly={Boolean(icon)}
          aria-label={icon ? title : undefined}
          title={icon ? title : undefined}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        >
          {icon ? null : title}
        </Button>
      ))}
    </div>
  );
}
