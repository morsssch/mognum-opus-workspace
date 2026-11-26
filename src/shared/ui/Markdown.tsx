import { useMemo } from 'react';
import { renderMarkdown } from './renderMarkdown';

interface MarkdownProps {
  source: string | null | undefined;
  article?: boolean;
  anchor?: boolean;
}

export function Markdown({ source, article = false, anchor = false }: MarkdownProps) {
  const { html } = useMemo(() => renderMarkdown(source, { article, anchor }), [source, article, anchor]);
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
