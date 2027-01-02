import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ApiError } from './api.ts';
import type { ReservationStatus } from './api.ts';

export const STATUS: Record<ReservationStatus, string> = {
  confirmada: 'Confirmada',
  en_estancia: 'En estancia',
  finalizada: 'Finalizada',
  no_se_presento: 'No se presentó',
  cancelada: 'Cancelada',
};

export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  console.error(error);
  return 'Ha ocurrido un error inesperado.';
}

/** Loads on opening and when `key` changes. `reload` keeps the current data on screen until the new one arrives. */
export function useLoad<T>(key: string, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key });
  const [version, setVersion] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let current = true;
    latest.current().then(
      (data) => current && setState({ key, data }),
      (error: unknown) =>
        current && setState((previous) => ({ ...(previous.key === key && previous), key, error: messageOf(error) })),
    );
    return () => {
      current = false;
    };
  }, [key, version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return state.key === key ? { data: state.data, error: state.error, reload } : { reload };
}

/** A screen may stay open for hours: it is refreshed on coming back to it, but not in the background. */
export function useRefreshOnReturn(reload: () => void): void {
  useEffect(() => {
    let hiddenAt = 0;
    const refresh = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (Date.now() - hiddenAt > 60_000) reload();
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [reload]);
}

export function Loaded<T>({
  state: { data, error, reload },
  children,
}: {
  state: { data?: T; error?: string; reload: () => void };
  children: (data: T) => ReactNode;
}) {
  return (
    <>
      {error !== undefined && (
        <div className="alert" role="alert">
          <span>{error}</span>
          <button className="b s" onClick={reload}>
            Reintentar
          </button>
        </div>
      )}
      {data !== undefined ? children(data) : error === undefined && <p className="muted">Cargando…</p>}
    </>
  );
}

// --- Brief messages ------------------------------------------------------------------------------------------------

let message = '';
let messageTimer: ReturnType<typeof setTimeout> | undefined;
const messageListeners = new Set<() => void>();

export function toast(text: string): void {
  message = text;
  clearTimeout(messageTimer);
  if (text !== '') messageTimer = setTimeout(() => toast(''), 5000);
  for (const listener of messageListeners) listener();
}

export function Toast() {
  const text = useSyncExternalStore(
    (listener) => {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    () => message,
  );
  return (
    <div id="toast" role="status">
      {text}
    </div>
  );
}

// --- Pieces --------------------------------------------------------------------------------------------------------

export function Header({ title, back, children }: { title: string; back?: string; children?: ReactNode }) {
  return (
    <header className="top">
      {back !== undefined && (
        <a className="back" href={back}>
          ← Volver
        </a>
      )}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label>
      {label}
      {hint !== undefined && <small> ({hint})</small>}
      {children}
    </label>
  );
}

export const textOf = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** What is different in `next`. Saving without having changed anything is a mistake worth telling. */
export function changedFields<T extends object>(current: T, next: Partial<T>): Partial<T> {
  const changes = Object.entries(next).filter(([name, value]) => current[name as keyof T] !== value);
  if (changes.length === 0) throw new ApiError('No has cambiado ningún dato.');
  return Object.fromEntries(changes) as Partial<T>;
}

/** Runs one action at a time, so that a double click does not send it twice. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (reason: unknown) {
      setError(messageOf(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function Panel({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="sheet-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="sheet-title">{title}</h2>
      {children}
    </dialog>
  );
}

/** A panel with a form. It stays open, with the reason, if the action is rejected. */
export function Sheet({
  title,
  submit,
  danger = false,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  submit: string;
  danger?: boolean;
  onClose: () => void;
  onSubmit: (form: FormData) => Promise<void>;
  children?: ReactNode;
}) {
  const { busy, error, run } = useAction();
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() => onSubmit(form));
  };
  return (
    <Panel title={title} busy={busy} onClose={onClose}>
      <form onSubmit={send}>
        {children}
        {error !== '' && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="acts">
          <button type="button" className="b" disabled={busy} onClick={onClose}>
            Volver
          </button>
          <button className={danger ? 'b d' : 'b p'} disabled={busy}>
            {busy ? 'Guardando…' : submit}
          </button>
        </div>
      </form>
    </Panel>
  );
}

/** Inside the form of a record: deactivating asks first, and activating does not need it. */
export function ActiveButton({
  active,
  onDeactivate,
  onActivate,
}: {
  active: boolean;
  onDeactivate: () => void;
  onActivate: () => Promise<void>;
}) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button
        type="button"
        className={active ? 'b s d' : 'b s'}
        disabled={busy}
        onClick={active ? onDeactivate : () => void run(onActivate)}
      >
        {active ? 'Desactivar' : 'Volver a activar'}
      </button>
      {error !== '' && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
