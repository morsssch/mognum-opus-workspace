import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Button } from './index';
import { Icon } from './Icon';
import { errorMessage, requestId } from '../lib/format';

type Notify = (text: string) => void;
export type FormValues = Record<string, string>;
export type DialogSubmit = (values: FormValues, form: FormData) => unknown | Promise<unknown>;

export interface DialogConfig {
  title: string;
  children: ReactNode;
  onSubmit?: DialogSubmit;
  submitLabel?: string;
  dangerLabel?: string;
  onDanger?: DialogSubmit;
  wide?: boolean;
}

const NoticeContext = createContext<Notify | null>(null);
const DialogContext = createContext<{ show: (config: DialogConfig) => void; close: () => void } | null>(null);

export function Feedback({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dismiss = useCallback(() => {
    clearTimeout(timer.current);
    setMessage('');
  }, []);
  const notify = useCallback<Notify>(
    (text) => {
      clearTimeout(timer.current);
      setMessage(text);
      timer.current = setTimeout(dismiss, 6500);
    },
    [dismiss],
  );
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <NoticeContext.Provider value={notify}>
      {children}
      <div id="status" className="toast" data-visible={!!message || undefined}>
        {message && <Icon name="info" size={20} />}
        <div role="status" aria-live="polite" aria-atomic="true">
          {message}
        </div>
        {message && (
          <Button
            type="button"
            variant="quiet"
            icon="close"
            iconOnly
            aria-label="Закрыть уведомление"
            onClick={dismiss}
          />
        )}
      </div>
    </NoticeContext.Provider>
  );
}
export function useNotice() {
  const notify = useContext(NoticeContext);
  if (!notify) throw new Error('Feedback provider is required.');
  return notify;
}

export function DialogProvider({ children, routeKey }: { children: ReactNode; routeKey?: string }) {
  const [dialog, setDialog] = useState<(DialogConfig & { id: string }) | null>(null);
  const show = useCallback((config: DialogConfig) => setDialog({ ...config, id: requestId() }), []);
  const close = useCallback(() => setDialog(null), []);
  useEffect(close, [close, routeKey]);
  return (
    <DialogContext.Provider value={{ show, close }}>
      {children}
      {dialog && <Dialog key={dialog.id} {...dialog} close={close} />}
    </DialogContext.Provider>
  );
}
export function useDialog() {
  const dialog = useContext(DialogContext);
  if (!dialog) throw new Error('Dialog provider is required.');
  return dialog;
}

function Dialog({
  title,
  children,
  onSubmit,
  submitLabel = 'Сохранить',
  dangerLabel,
  onDanger,
  wide = false,
  close,
}: DialogConfig & { close: () => void }) {
  const node = useRef<HTMLDialogElement>(null),
    alert = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = node.current,
      previous = document.activeElement;
    if (!dialog) return;
    dialog.showModal();
    const initialFocus =
      dialog.querySelector<HTMLElement>('input:not([type=hidden]),textarea,[role=combobox]') ??
      dialog.querySelector<HTMLElement>('#modal-title');
    initialFocus?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  function collect(form: HTMLFormElement) {
    const data = new FormData(form);
    const values: FormValues = {};
    for (const [key, value] of data) {
      if (typeof value === 'string') values[key] = value;
    }
    return { values, data };
  }
  function missingField(form: HTMLFormElement) {
    return [...form.querySelectorAll('[role=combobox][aria-required=true]')].find(
      (control) =>
        control.previousElementSibling instanceof HTMLInputElement && !control.previousElementSibling.value,
    );
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !onSubmit) return;
    const form = event.currentTarget;
    const missing = missingField(form);
    if (missing) {
      missing.dispatchEvent(new Event('select-invalid'));
      const labelId = missing.getAttribute('aria-labelledby');
      const label = labelId && document.getElementById(labelId)?.textContent;
      setError(label ? 'Заполните поле «' + label + '».' : 'Заполните обязательное поле.');
      return;
    }
    const { values, data } = collect(form);
    setError('');
    setBusy(true);
    try {
      const after = await onSubmit(values, data);
      close();
      if (typeof after === 'function') after();
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }
  async function danger() {
    if (busy || !onDanger) return;
    const form = node.current?.querySelector('form');
    if (!form) return;
    const { values, data } = collect(form);
    setError('');
    setBusy(true);
    try {
      const after = await onDanger(values, data);
      close();
      if (typeof after === 'function') after();
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={node}
      className={wide ? 'dialog-wide' : ''}
      aria-labelledby="modal-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <header className="modal-h">
        <h2 id="modal-title" tabIndex={-1}>
          {title}
        </h2>
        <Button variant="quiet" icon="close" disabled={busy} onClick={close}>
          Закрыть
        </Button>
      </header>
      <section className="modal-body">
        {onSubmit || onDanger ? (
          <form className="form-fields" method="post" aria-busy={busy} onSubmit={submit}>
            <div ref={alert} className="error" role="alert" tabIndex={-1} hidden={!error}>
              {error}
            </div>
            {children}
            <footer>
              {!onDanger && <Button variant="quiet" disabled={busy} onClick={close}>Отмена</Button>}
              {onDanger && (
                <Button variant="danger" disabled={busy} onClick={danger}>
                  {dangerLabel ?? 'Отклонить'}
                </Button>
              )}
              {onSubmit && (
                <Button type="submit" variant="primary" busy={busy}>
                  {submitLabel}
                </Button>
              )}
            </footer>
          </form>
        ) : (
          children
        )}
      </section>
    </dialog>
  );
}

export function useCopy() {
  const notify = useNotice(),
    { show } = useDialog();
  return async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify('Скопировано.');
    } catch {
      show({
        title: 'Скопируйте текст вручную',
        children: (
          <label className="field">
            Текст
            <textarea readOnly defaultValue={value} onFocus={(event) => event.target.select()} />
          </label>
        ),
      });
    }
  };
}
