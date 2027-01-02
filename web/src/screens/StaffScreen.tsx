import { useState } from 'react';
import { ApiError, getSession, listAll, request } from '../api.ts';
import type { Account } from '../api.ts';
import { ActiveButton, changedFields, Field, Header, Loaded, Sheet, textOf, toast, useLoad } from '../ui.tsx';

const roles: Record<Account['role'], string> = { administrador: 'Administrador', recepcionista: 'Recepcionista' };

/** RF-004 to RF-006 and RF-075. */
export function StaffScreen() {
  const state = useLoad('staff', async () =>
    (await listAll<Account>('/usuarios')).items.sort((a, b) => a.username.localeCompare(b.username, 'es')),
  );
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const close = () => {
    setEditing(null);
    state.reload();
  };
  return (
    <>
      <Header title="Personal" back="#/mas" />
      <Loaded state={state}>
        {(accounts) => (
          <>
            <div className="acts">
              <button className="b p" onClick={() => setEditing('new')}>
                Añadir cuenta
              </button>
            </div>
            {accounts.map((account) => (
              <button className="row" key={account.id} onClick={() => setEditing(account)}>
                <span>
                  <b>{account.username}</b>
                  <small>
                    {roles[account.role]}
                    {isOwn(account) && ' · Tu cuenta'}
                  </small>
                </span>
                {!account.active && <span className="tag">Desactivada</span>}
                <span>Editar</span>
              </button>
            ))}
          </>
        )}
      </Loaded>
      {editing !== null && (
        <AccountSheet
          account={editing === 'new' ? null : editing}
          onClose={close}
          onDone={(message) => {
            toast(message);
            close();
          }}
        />
      )}
    </>
  );
}

const isOwn = ({ id }: Account) => id === getSession()?.accountId;

function AccountSheet({
  account,
  onClose,
  onDone,
}: {
  account: Account | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const own = account !== null && isOwn(account);
  if (account !== null && leaving) {
    return (
      <Sheet
        title={`¿Desactivar a ${account.username}?`}
        submit="Desactivar"
        danger
        onClose={() => setLeaving(false)}
        onSubmit={async () => {
          await request('POST', `/usuarios/${account.id}/desactivar`);
          onDone('Cuenta desactivada');
        }}
      >
        <p>No podrá entrar y se cerrarán sus sesiones abiertas. Lo que hizo se conserva en la auditoría.</p>
        {own && <p className="note warn">Es tu cuenta: otro administrador tendría que volver a activarla.</p>}
      </Sheet>
    );
  }
  return (
    <Sheet
      key="edit"
      title={account === null ? 'Añadir cuenta' : `Editar ${account.username}`}
      submit="Guardar"
      onClose={onClose}
      onSubmit={async (form) => {
        const next = { username: textOf(form, 'username'), role: textOf(form, 'role') as Account['role'] };
        const password = readPassword(form);
        if (account === null) await request('POST', '/usuarios', { ...next, password });
        else {
          const changes = changedFields({ ...account, password: '' }, { ...next, password });
          await request('PATCH', `/usuarios/${account.id}`, changes);
        }
        onDone(account === null ? 'Cuenta añadida' : 'Cuenta cambiada');
      }}
    >
      <Field label="Usuario">
        <input
          name="username"
          required
          maxLength={100}
          pattern=".*\S.*"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={account?.username}
        />
      </Field>
      <Field label="Permisos">
        <select name="role" defaultValue={account?.role ?? 'recepcionista'}>
          {Object.entries(roles).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label={account === null ? 'Contraseña' : 'Contraseña nueva'}
        hint={account === null ? undefined : 'opcional'}
      >
        <input name="password" type="password" required={account === null} autoComplete="new-password" />
      </Field>
      <Field label="Repite la contraseña">
        <input name="repeated" type="password" required={account === null} autoComplete="new-password" />
      </Field>
      <p className="muted">Al menos 12 caracteres.</p>
      {account !== null && (
        <p className="note">
          Al cambiar la contraseña o los permisos{own ? ' de tu cuenta, tendrás' : ', tendrá'} que volver a entrar.
        </p>
      )}
      {account !== null && (
        <ActiveButton
          active={account.active}
          onDeactivate={() => setLeaving(true)}
          onActivate={async () => {
            await request('PATCH', `/usuarios/${account.id}`, { active: true });
            onDone('Cuenta activada');
          }}
        />
      )}
    </Sheet>
  );
}

/** A password is never trimmed. It is empty if it was left as it is. */
function readPassword(form: FormData): string {
  const password = String(form.get('password'));
  if (password !== form.get('repeated')) throw new ApiError('Las contraseñas no coinciden.');
  if (password === '') return password;
  if ([...password].length < 12) throw new ApiError('La contraseña debe tener al menos 12 caracteres.');
  if (new TextEncoder().encode(password).length > 72) throw new ApiError('La contraseña es demasiado larga.');
  return password;
}
