import { Marked } from 'marked';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Markdown } from '../../shared/ui';

export const markdownLimit = 32_000;
const parser = new Marked({ gfm:true });
type Block = { start: number; end: number; raw: string };

function scanBlocks(source: string): Block[] | null {
  const tokens = parser.lexer(source);
  if (Object.keys(tokens.links).length) return null;
  let offset = 0;
  const blocks: Block[] = [];
  for (const token of tokens) {
    const start = source.indexOf(token.raw, offset);
    if (start < 0 || source.slice(offset, start).trim()) return null;
    offset = start + token.raw.length;
    if (token.type !== 'space') {
      const raw = token.raw.replace(/\n+$/, '');
      blocks.push({ start, end:start + raw.length, raw });
    }
  }
  return source.slice(offset).trim() ? null : blocks;
}
export type EditorView = 'blocks' | 'source' | 'preview';

export function MarkdownEditor({ value, view, onChange }: { value:string; view:EditorView; onChange:(value:string)=>void }) {
  const blocks = useMemo(() => view === 'blocks' ? scanBlocks(value) : null, [value, view]);
  const [active, setActive] = useState<{ index:number; source:string; blocks:Block[]; text:string }>();
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (active) input.current?.focus({ preventScroll:true });
  }, [active?.index]);
  if (view === 'preview') {
    return <section aria-label="Предпросмотр" className="doc-body editor-preview">
      {value.trim() ? <Markdown source={value} article /> : <p className="muted">Текст статьи появится здесь.</p>}
    </section>;
  }
  if (view === 'source' || (!blocks && !active)) {
    return <label className="editor-source-label">
      <span>Текст Markdown</span>
      <textarea value={value} rows={16} maxLength={markdownLimit} onChange={(event) => onChange(event.target.value)} />
    </label>;
  }

  const rendered = active?.blocks ?? blocks ?? [];
  function begin(index: number) {
    const block = rendered[index];
    if (block) setActive({ index, source:value, blocks:rendered, text:block.raw });
  }

  return (
    <section aria-label="Текст статьи" className="doc-body editor-live">
      {rendered.map((block, index) => (
        active?.index === index ? (
          <textarea ref={input} key={index} aria-label={`Текст блока ${index + 1}`} rows={Math.max(3, active.text.split('\n').length)}
            maxLength={markdownLimit - active.source.length + block.raw.length} value={active.text}
            onBlur={() => setActive(undefined)}
            onKeyDown={(event) => { if (event.key === 'Escape') event.currentTarget.blur(); }}
            onChange={(event) => {
              const text = event.target.value;
              setActive({ ...active, text });
              onChange(active.source.slice(0, block.start) + text + active.source.slice(block.end));
            }} />
        ) : (
          <div key={index} className="editor-block">
            <div onClick={(event) => {
              if (!(event.target instanceof Element) || event.target.closest('a') || window.getSelection()?.toString()) return;
              begin(index);
            }}>
              <Markdown source={block.raw} article />
            </div>
            <Button variant="quiet" onClick={() => begin(index)} aria-label={`Редактировать блок ${index + 1}`}>Изменить</Button>
          </div>
        )
      ))}
      {!active && (
        <label className="editor-source-label editor-append">
          <span>{rendered.length ? 'Добавить абзац' : 'Текст Markdown'}</span>
          <textarea rows={3} value={rendered.length ? '' : value} maxLength={markdownLimit} placeholder={rendered.length ? 'Новый абзац или заголовок' : 'Начните писать…'}
            onChange={(event) => {
              if (!rendered.length) {
                onChange(event.target.value);
                return;
              }
              const separator = value.endsWith('\n\n') ? '' : value.endsWith('\n') ? '\n' : '\n\n';
              const start = value.length + separator.length;
              const text = event.target.value.slice(0, markdownLimit - start);
              if (!text || start >= markdownLimit) return;
              setActive({ index:rendered.length, source:value + separator, blocks:[...rendered, { start, end:start, raw:'' }], text });
              onChange(value + separator + text);
            }} />
        </label>
      )}
    </section>
  );
}
