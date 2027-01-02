import { useState } from 'react';
import { ApiError, listAll, request } from '../api.ts';
import type { PricingRule } from '../api.ts';
import { parsePercentage, parseUsd, showUsd } from '../format.ts';
import { ActiveButton, changedFields, Field, Header, Loaded, Sheet, textOf, toast, useLoad } from '../ui.tsx';

const modes: Record<PricingRule['mode'], string> = {
  porcentaje: 'Porcentaje',
  fijo_por_noche: 'Importe por noche',
  fijo_por_estancia: 'Importe por estancia',
};

/** RF-047. */
export function TaxesScreen() {
  const state = useLoad('taxes', async () => (await listAll<PricingRule>('/impuestos-y-cargos')).items);
  const [editing, setEditing] = useState<PricingRule | 'new' | null>(null);
  const close = () => {
    setEditing(null);
    state.reload();
  };
  return (
    <>
      <Header title="Impuestos y cargos" back="#/mas">
        <p className="muted">Se suman al precio de las noches. Los cambios no alteran las reservas ya confirmadas.</p>
      </Header>
      <Loaded state={state}>
        {(rules) => (
          <>
            <div className="acts">
              <button className="b p" onClick={() => setEditing('new')}>
                Añadir
              </button>
            </div>
            {rules.map((rule) => (
              <button className="row" key={rule.id} onClick={() => setEditing(rule)}>
                <span>
                  <b>{rule.name}</b>
                  <small>{describeRule(rule)}</small>
                </span>
                {!rule.active && <span className="tag">Desactivado</span>}
                <span>Editar</span>
              </button>
            ))}
            {rules.length === 0 && (
              <p className="note">No hay ninguno: el total de una reserva es la suma de sus noches.</p>
            )}
          </>
        )}
      </Loaded>
      {editing !== null && (
        <RuleSheet
          rule={editing === 'new' ? null : editing}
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

function describeRule({ kind, mode, value, appliesToCharges }: PricingRule): string {
  const amount =
    mode === 'porcentaje'
      ? `${value.replace('.', ',')} %${appliesToCharges ? ' de las noches y los cargos' : ' de las noches'}`
      : `${showUsd(value)} por ${mode === 'fijo_por_noche' ? 'noche' : 'estancia'}`;
  return `${kind === 'impuesto' ? 'Impuesto' : 'Cargo'} · ${amount}`;
}

function RuleSheet({
  rule,
  onClose,
  onDone,
}: {
  rule: PricingRule | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [kind, setKind] = useState(rule?.kind ?? 'impuesto');
  const [mode, setMode] = useState(rule?.mode ?? 'porcentaje');
  const [leaving, setLeaving] = useState(false);
  if (rule !== null && leaving) {
    return (
      <Sheet
        title={`¿Desactivar ${rule.name}?`}
        submit="Desactivar"
        danger
        onClose={() => setLeaving(false)}
        onSubmit={async () => {
          await request('PATCH', `/impuestos-y-cargos/${rule.id}`, { active: false });
          onDone('Desactivado');
        }}
      >
        <p>Dejará de sumarse en las reservas nuevas y en las que cambien de fechas o de tipo.</p>
      </Sheet>
    );
  }
  const percentage = mode === 'porcentaje';
  return (
    <Sheet
      key="edit"
      title={rule === null ? 'Añadir impuesto o cargo' : `Editar ${rule.name}`}
      submit="Guardar"
      onClose={onClose}
      onSubmit={async (form) => {
        const typed = textOf(form, 'value');
        const value = percentage ? parsePercentage(typed) : parseUsd(typed);
        if (value === null) {
          throw new ApiError(
            percentage
              ? 'Escribe un porcentaje mayor que 0 y hasta 100, como 15 o 2,5.'
              : 'Escribe un importe mayor que cero, como 3 o 3,50.',
          );
        }
        const next = { name: textOf(form, 'name'), mode, value, appliesToCharges: form.has('appliesToCharges') };
        if (rule === null) await request('POST', '/impuestos-y-cargos', { kind, ...next });
        else {
          const changes = changedFields(rule, next);
          // The API asks for the value again with a new mode, even if the number is the same.
          await request('PATCH', `/impuestos-y-cargos/${rule.id}`, { ...changes, ...('mode' in changes && { value }) });
        }
        onDone(rule === null ? 'Añadido' : 'Guardado');
      }}
    >
      {rule === null && (
        <Field label="Qué es">
          <select value={kind} onChange={(event) => setKind(event.target.value as PricingRule['kind'])}>
            <option value="impuesto">Impuesto</option>
            <option value="cargo">Cargo</option>
          </select>
        </Field>
      )}
      <Field label="Nombre">
        <input name="name" required maxLength={100} pattern=".*\S.*" autoComplete="off" defaultValue={rule?.name} />
      </Field>
      <div className="pair">
        <Field label="Se calcula como">
          <select value={mode} onChange={(event) => setMode(event.target.value as PricingRule['mode'])}>
            {Object.entries(modes).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={percentage ? 'Porcentaje' : 'Importe en USD'}>
          <input
            name="value"
            inputMode="decimal"
            required
            autoComplete="off"
            defaultValue={rule?.value.replace('.', ',')}
          />
        </Field>
      </div>
      {kind === 'impuesto' && percentage && (
        <label className="check">
          <input type="checkbox" name="appliesToCharges" defaultChecked={rule?.appliesToCharges} />
          Calcularlo también sobre los cargos
        </label>
      )}
      {rule !== null && (
        <ActiveButton
          active={rule.active}
          onDeactivate={() => setLeaving(true)}
          onActivate={async () => {
            await request('PATCH', `/impuestos-y-cargos/${rule.id}`, { active: true });
            onDone('Activado');
          }}
        />
      )}
    </Sheet>
  );
}
