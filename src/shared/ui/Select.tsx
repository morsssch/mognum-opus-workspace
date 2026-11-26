import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Icon } from './Icon';

interface SelectProps<Value extends string> {
  name: string;
  label: string;
  options: readonly (readonly [Value, string])[];
  value?: Value;
  defaultValue?: Value | null;
  required?: boolean;
  hideLabel?: boolean;
  onChange?: (value: Value) => void;
}

export function Select<Value extends string>({
  name,
  label,
  options,
  value,
  defaultValue,
  required = false,
  hideLabel = false,
  onChange,
}: SelectProps<Value>) {
  const key = useId();
  const [internal, setInternal] = useState<Value | ''>(defaultValue ?? options[0]?.[0] ?? '');
  const selected = value ?? internal;
  const current = Math.max(
    options.findIndex(([id]) => id === selected),
    0,
  );
  const [index, setIndex] = useState<number | null>(null);
  const [invalid, setInvalid] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    toggle = useRef<HTMLButtonElement>(null),
    list = useRef<HTMLDivElement>(null),
    typed = useRef({ text: '', at: 0 });
  const open = index !== null;

  useLayoutEffect(() => {
    if (!open) return;
    const popup = list.current;
    const trigger = toggle.current;
    if (!popup || !trigger) return;
    popup.showPopover?.();
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const down = below >= Math.min(popup.scrollHeight, 225) || below >= above;
      const maxHeight = Math.max(42, Math.min(down ? below : above, 280));
      const width = Math.min(Math.max(rect.width, 144), window.innerWidth - 16);
      Object.assign(popup.style, {
        width: width + 'px',
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px',
        maxHeight: maxHeight + 'px',
        top:
          (down ? rect.bottom + 5 : Math.max(8, rect.top - Math.min(maxHeight, popup.scrollHeight) - 5)) +
          'px',
      });
    };
    place();
    window.addEventListener('resize', place);
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !popup.contains(event.target)) place();
    };
    window.addEventListener('scroll', scroll, true);
    return () => {
      popup.hidePopover?.();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [open]);

  useEffect(() => {
    const popup = list.current;
    if (index === null || !popup) return;
    const candidate = popup.children[index];
    const option = candidate instanceof HTMLElement ? candidate : null;
    if (option && option.offsetTop < popup.scrollTop) popup.scrollTop = option.offsetTop;
    if (option && option.offsetTop + option.offsetHeight > popup.scrollTop + popup.clientHeight) {
      popup.scrollTop = option.offsetTop + option.offsetHeight - popup.clientHeight;
    }
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !root.current?.contains(event.target)) setIndex(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [index]);

  useEffect(() => {
    const trigger = toggle.current;
    if (!trigger) return;
    const invalid = () => setInvalid(true);
    trigger.addEventListener('select-invalid', invalid);
    return () => trigger.removeEventListener('select-invalid', invalid);
  }, []);

  function commit(n: number) {
    const choice = options[n];
    if (!choice) return;
    if (value === undefined) setInternal(choice[0]);
    onChange?.(choice[0]);
    setInvalid(false);
    setIndex(null);
  }
  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const key = event.key;
    if (!options.length) return;
    if (key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setIndex(null);
      return;
    }
    if (key === 'Tab') {
      if (open) commit(index);
      return;
    }
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      open ? commit(index) : setIndex(current);
      return;
    }
    if (['Home', 'End', 'ArrowDown', 'ArrowUp'].includes(key)) {
      event.preventDefault();
      if (key === 'Home' || key === 'End') setIndex(key === 'Home' ? 0 : options.length - 1);
      else
        setIndex(
          open ? Math.min(options.length - 1, Math.max(0, index + (key === 'ArrowDown' ? 1 : -1))) : current,
        );
      return;
    }
    if (key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const now = Date.now(),
      char = key.toLocaleLowerCase('ru');
    const prefix = now - typed.current.at > 500 ? char : typed.current.text + char;
    typed.current = { text: prefix, at: now };
    const repeats = [...prefix].every((letter) => letter === char);
    const indexes = options.map((_, n) => (n + (index ?? current) + (repeats ? 1 : 0)) % options.length);
    const match = indexes.find((n) =>
      options[n]?.[1].toLocaleLowerCase('ru').startsWith(repeats ? char : prefix),
    );
    setIndex(match ?? index ?? current);
  }
  return (
    <div className="field select-field" ref={root}>
      <span className="field-label" id={key + '-label'} data-hidden={hideLabel || undefined}>
        {label}
      </span>
      <input type="hidden" name={name} value={options[current]?.[0] ?? ''} />
      <button
        type="button"
        ref={toggle}
        className="select-trigger"
        role="combobox"
        aria-labelledby={key + '-label'}
        aria-controls={key + '-list'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-activedescendant={open ? key + '-' + index : undefined}
        disabled={!options.length}
        onKeyDown={keyDown}
        onClick={() => setIndex(open ? null : current)}
      >
        <span>{options[current]?.[1] ?? 'Нет вариантов'}</span>
        <Icon name="chevron" size={16} />
      </button>
      <div
        className="select-list"
        id={key + '-list'}
        ref={list}
        role="listbox"
        aria-labelledby={key + '-label'}
        popover="manual"
        hidden={!open}
      >
        {options.map(([id, title], n) => (
          <div
            className={`select-option ${index === n ? 'highlight' : ''}`}
            id={key + '-' + n}
            key={id}
            role="option"
            aria-selected={n === current}
            onClick={() => {
              commit(n);
              toggle.current?.focus({ preventScroll: true });
            }}
          >
            <span>{title}</span>
            <Icon name="check" size={16} />
          </div>
        ))}
      </div>
    </div>
  );
}
