import type { FormEvent } from 'react';
import { ApiError, hasSessionEnded, login } from '../api.ts';
import { Field, useAction } from '../ui.tsx';

export function LoginScreen() {
  const { busy, error, run } = useAction();
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      try {
        await login(String(form.get('username')), String(form.get('password')));
      } catch (reason: unknown) {
        if (reason instanceof ApiError && reason.status === 400) {
          throw new ApiError('El usuario o la contraseña no son correctos.', 400);
        }
        throw reason;
      }
    });
  };
  return (
    <main className="login">
      <h1>ReservaFácil</h1>
      <p>Recepción del hotel</p>
      <form onSubmit={send}>
        {hasSessionEnded() && <p className="note">Tu sesión ha terminado. Vuelve a entrar.</p>}
        <Field label="Usuario">
          <input name="username" required autoComplete="username" autoCapitalize="none" spellCheck={false} />
        </Field>
        <Field label="Contraseña">
          <input name="password" type="password" required autoComplete="current-password" />
        </Field>
        {error !== '' && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="b p" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  );
}
