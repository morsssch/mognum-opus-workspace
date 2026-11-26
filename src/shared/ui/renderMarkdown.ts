import { Marked } from 'marked';
import { escape } from '../lib/format';

const parse = new Marked({ gfm: true, renderer: { html: (token) => escape(token.raw) } });
const allowed = new Set(
  'A BLOCKQUOTE BR CODE DEL DIV EM H1 H2 H3 H4 H5 H6 HR LI OL P PRE STRONG TABLE TBODY TD TH THEAD TR UL'.split(
    ' ',
  ),
);

export interface Heading {
  id: string;
  label: string;
  level: number;
}

interface MarkdownOptions {
  article?: boolean;
  anchor?: boolean;
}

export function renderMarkdown(
  source: string | null | undefined,
  { article = false, anchor }: MarkdownOptions = {},
) {
  const root = document.createElement('template');
  root.innerHTML = parse.parse(source ?? '', { async: false });
  const outline: Heading[] = [];
  let headingCount = 0;
  for (const node of root.content.querySelectorAll('*')) {
    const tag = node.tagName;
    const href = tag === 'A' ? node.getAttribute('href') : null;
    const alt = tag === 'IMG' ? node.getAttribute('alt') : null;
    const checked = tag === 'INPUT' && node.hasAttribute('checked');
    if (!allowed.has(tag)) {
      node.replaceWith(
        document.createTextNode(tag === 'INPUT' ? (checked ? '✓ ' : '○ ') : alt || node.textContent || ''),
      );
      continue;
    }
    for (const attribute of Array.from(node.attributes)) node.removeAttribute(attribute.name);
    if (node instanceof HTMLAnchorElement && href) {
      try {
        if (/^#(?:task|doc)\/\d+(?:\/\d+(?:\/[a-z\d-]+)?)?$/.test(href)) node.setAttribute('href', href);
        else {
          const url = new URL(href);
          if (url.protocol === 'https:' && !url.username && !url.password) {
            node.href = url.href;
            node.target = '_blank';
            node.rel = 'noopener noreferrer';
          }
        }
      } catch {}
      if (!node.hasAttribute('href')) node.replaceWith(...node.childNodes);
    }
    if (/^H[1-6]$/.test(tag)) {
      // The article already has its H1. In summaries use one consistent subheading level.
      const level = article ? Math.max(2, Number(tag[1])) : 3;
      const heading = document.createElement('h' + level);
      heading.append(...node.childNodes);
      if (article && anchor) {
        heading.id = 'section-' + ++headingCount;
        heading.tabIndex = -1;
        if (level <= 3) outline.push({ id: heading.id, label: heading.textContent ?? '', level });
      }
      node.replaceWith(heading);
    }
    if (tag === 'TABLE') {
      const wrapper = document.createElement('div');
      wrapper.className = 'table-scroll';
      node.replaceWith(wrapper);
      wrapper.append(node);
    }
  }
  return {
    html: `<div class="prose rich${article ? ' article-body' : ''}">${root.innerHTML}</div>`,
    outline,
  };
}
