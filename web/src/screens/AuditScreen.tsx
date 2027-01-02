import { useState } from 'react';
import type { FormEvent } from 'react';
import { listAll, loadCatalog } from '../api.ts';
import type { Account, AuditEvent, Catalog } from '../api.ts';
import { addDays, plural, showInstant } from '../format.ts';
import { Field, Header, Loaded, textOf, useLoad } from '../ui.tsx';

const actions: Record<AuditEvent['action'], string> = {
  iniciar_sesion: 'Inicio de sesión',
  crear_usuario: 'Añadió una cuenta',
  modificar_usuario: 'Cambió una cuenta',
  desactivar_usuario: 'Desactivó una cuenta',
  crear_tipo_habitacion: 'Añadió un tipo',
  modificar_tipo_habitacion: 'Cambió un tipo',
  desactivar_tipo_habitacion: 'Desactivó un tipo',
  crear_habitacion: 'Añadió una habitación',
  modificar_habitacion: 'Cambió una habitación',
  desactivar_habitacion: 'Desactivó una habitación',
  cambiar_estado_habitacion: 'Cambió el estado de una habitación',
  crear_bloqueo: 'Bloqueó una habitación',
  modificar_bloqueo: 'Cambió un bloqueo',
  liberar_bloqueo: 'Liberó un bloqueo',
  crear_tarifa: 'Puso tarifas',
  modificar_tarifa: 'Cambió una tarifa',
  crear_impuesto_o_cargo: 'Añadió un impuesto o cargo',
  modificar_impuesto_o_cargo: 'Cambió un impuesto o cargo',
  crear_reserva: 'Creó una reserva',
  modificar_reserva: 'Cambió una reserva',
  asignar_habitacion: 'Asignó una habitación',
  cancelar_reserva: 'Canceló una reserva',
  solicitar_cambio: 'Pidió un cambio',
  aprobar_cambio: 'Aprobó un cambio',
  rechazar_cambio: 'Rechazó un cambio',
  crear_solicitud_en_espera: 'Añadió a la lista de espera',
  confirmar_solicitud_en_espera: 'Confirmó desde la lista de espera',
  retirar_solicitud_en_espera: 'Retiró de la lista de espera',
  registrar_check_in: 'Registró una entrada',
  registrar_check_out: 'Registró una salida',
  confirmar_ausencia: 'Confirmó una ausencia',
  corregir_huesped: 'Corrigió datos del huésped',
  registrar_pago: 'Registró un pago',
  registrar_reembolso: 'Registró un reembolso',
  consultar_huesped: 'Consultó datos de un huésped',
  listar_huespedes: 'Listó huéspedes',
};
const outcomes: Record<AuditEvent['outcome'], string> = {
  exitoso: 'Correcto',
  rechazado: 'Rechazado',
  fallido: 'Fallido',
};
const resources: Record<AuditEvent['resourceType'], string> = {
  usuario: 'Cuenta',
  tipo_habitacion: 'Tipo',
  habitacion: 'Habitación',
  bloqueo: 'Bloqueo',
  tarifa: 'Tarifa',
  impuesto_o_cargo: 'Impuesto o cargo',
  reserva: 'Reserva',
  solicitud_de_cambio: 'Solicitud de cambio',
  solicitud_en_espera: 'Solicitud en espera',
};
const fieldNames: Record<string, string> = {
  active: 'activo',
  amountUsd: 'importe',
  appliesToCharges: 'aplicar a los cargos',
  arrival: 'entrada',
  cancelarSinDisponibilidad: 'cancelar si no hay habitación',
  capacity: 'capacidad',
  departure: 'salida',
  description: 'descripción',
  email: 'correo',
  endsOn: 'fin',
  fullName: 'nombre',
  guests: 'huéspedes',
  identityDocument: 'documento',
  location: 'ubicación',
  maxCapacity: 'capacidad',
  mode: 'forma de cálculo',
  name: 'nombre',
  notes: 'notas',
  number: 'número',
  password: 'contraseña',
  phone: 'teléfono',
  role: 'permisos',
  roomId: 'habitación',
  roomTypeId: 'tipo',
  startsOn: 'inicio',
  username: 'usuario',
  value: 'valor',
};

const STEP = 100;
const names = ['from', 'to', 'action', 'outcome', 'accountId'] as const;
type Filters = Record<(typeof names)[number], string>;
const none: Filters = { from: '', to: '', action: '', outcome: '', accountId: '' };

/** RF-073. */
export function AuditScreen() {
  const [filters, setFilters] = useState(none);
  const [max, setMax] = useState(STEP);
  const people = useLoad('people', async () => {
    const [catalog, accounts] = await Promise.all([loadCatalog(), listAll<Account>('/usuarios')]);
    return { catalog, accounts: new Map(accounts.items.map(({ id, username }) => [id, username])) };
  });
  const events = useLoad(JSON.stringify(filters), () =>
    // The last day is included on screen, but not in the API.
    listAll<AuditEvent>('/auditoria/eventos', { ...filters, to: filters.to && addDays(filters.to, 1) }, max),
  );
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setMax(STEP);
    setFilters(Object.fromEntries(names.map((name) => [name, textOf(form, name)])) as Filters);
    events.reload();
  };
  const options = (labels: Iterable<[string, string]>) => (
    <>
      <option value="">Todo</option>
      {[...labels].map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </>
  );
  return (
    <>
      <Header title="Auditoría" back="#/mas">
        <p className="muted">Quién hizo qué, lo más reciente primero. Solo lectura.</p>
      </Header>
      <Loaded state={people}>
        {({ catalog, accounts }) => (
          <>
            <form className="filters" onSubmit={search}>
              <Field label="Desde">
                <input name="from" type="date" />
              </Field>
              <Field label="Hasta">
                <input name="to" type="date" />
              </Field>
              <Field label="Persona">
                <select name="accountId">{options(accounts)}</select>
              </Field>
              <Field label="Resultado">
                <select name="outcome">{options(Object.entries(outcomes))}</select>
              </Field>
              <Field label="Acción">
                <select name="action">{options(Object.entries(actions))}</select>
              </Field>
              <button className="b">Filtrar</button>
            </form>
            <Loaded state={events}>
              {({ items, more }) => (
                <>
                  {items.map((event) => (
                    <div className="row" key={event.id}>
                      <span>
                        <b>{actions[event.action]}</b>
                        <small>
                          {showInstant(event.occurredAt, { year: 'numeric' })} ·{' '}
                          {event.accountId === null ? 'Cuenta no identificada' : accounts.get(event.accountId)}
                        </small>
                        <small>
                          <Resource event={event} catalog={catalog} accounts={accounts} />
                        </small>
                      </span>
                      <span className={`tag ${event.outcome}`}>{outcomes[event.outcome]}</span>
                    </div>
                  ))}
                  {items.length === 0 && <p className="note">No hay nada registrado con esos filtros.</p>}
                  {more && (
                    <div className="acts">
                      <button
                        className="b"
                        onClick={() => {
                          setMax(items.length + STEP);
                          events.reload();
                        }}
                      >
                        Ver más
                      </button>
                    </div>
                  )}
                </>
              )}
            </Loaded>
          </>
        )}
      </Loaded>
    </>
  );
}

function Resource({
  event: { resourceType, resourceId, recordCount, fields },
  catalog,
  accounts,
}: {
  event: AuditEvent;
  catalog: Catalog;
  accounts: Map<string, string>;
}) {
  const details = [
    recordCount !== null && plural(recordCount, 'registro', 'registros'),
    fields.length > 0 && `Datos: ${fields.map((name) => fieldNames[name] ?? name).join(', ')}`,
  ]
    .filter(Boolean)
    .join(' · ');
  if (resourceId === null) return details;
  const name =
    resourceType === 'usuario'
      ? accounts.get(resourceId)
      : resourceType === 'habitacion'
        ? catalog.rooms.get(resourceId)?.number
        : resourceType === 'tipo_habitacion'
          ? catalog.types.get(resourceId)?.name
          : undefined;
  const label = `${resources[resourceType]} ${name ?? `n.º ${resourceId}`}`;
  return (
    <>
      {resourceType === 'reserva' ? <a href={`#/reservas/${resourceId}`}>{label}</a> : label}
      {details && ` · ${details}`}
    </>
  );
}
