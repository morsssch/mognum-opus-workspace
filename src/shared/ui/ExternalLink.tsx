import type { ComponentPropsWithoutRef } from 'react';
import { httpsLink } from '../lib/format';

export function ExternalLink({ href, children, ...props }: ComponentPropsWithoutRef<'a'>) {
  const url = httpsLink(href);
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" {...props}>
      {children || new URL(url).hostname}
    </a>
  ) : null;
}
