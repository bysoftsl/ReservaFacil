import { useState } from 'react';
import { listAll, loadCatalog, request } from '../api.ts';
import type { Balance, Catalog, Movement, Page, Reservation, Role } from '../api.ts';
import { compareUsd, hotelNow, showDate, showInstant, showUsd } from '../format.ts';
import { Header, Loaded, STATUS, toast, useLoad } from '../ui.tsx';
import { ActionSheet } from './ReservationActions.tsx';
import type { Action } from './ReservationActions.tsx';

const movementTypes: Record<Movement['type'], string> = {
  anticipo: 'Anticipo',
  pago_parcial: 'Pago parcial',
  pago_completo: 'Pago completo',
  reembolso: 'Reembolso',
};

interface Details {
  catalog: Catalog;
  reservation: Reservation;
  movements: Movement[];
  saldo: Balance;
}

async function loadReservation(id: string): Promise<Details> {
  const [catalog, reservation, balance, movements] = await Promise.all([
    loadCatalog(),
    request<Reservation>('GET', `/reservas/${id}`),
    request<Page<Movement> & { saldo: Balance }>('GET', `/reservas/${id}/movimientos?limit=1`),
    listAll<Movement>(`/reservas/${id}/movimientos`),
  ]);
  return { catalog, reservation, movements: movements.items, saldo: balance.saldo };
}

export function ReservationScreen({ id, role }: { id: string; role: Role }) {
  const state = useLoad(id, () => loadReservation(id));
  const [action, setAction] = useState<Action | null>(null);
  const finish = (message: string) => {
    setAction(null);
    toast(message);
    state.reload();
  };
  return (
    <>
      {state.data === undefined && <Header title="Reserva" back="#/reservas" />}
      <Loaded state={state}>
        {(details) => (
          <>
            <ReservationDetails {...details} role={role} onAction={setAction} />
            {action !== null && (
              <ActionSheet
                // Each action starts with a form of its own.
                key={action.kind}
                {...details}
                role={role}
                action={action}
                onAction={setAction}
                onClose={() => setAction(null)}
                onDone={finish}
              />
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function ReservationDetails({
  catalog,
  reservation,
  movements,
  saldo,
  role,
  onAction,
}: Details & { role: Role; onAction: (action: Action) => void }) {
  const { guest, status, arrival, departure } = reservation;
  const room = reservation.roomId === null ? undefined : catalog.rooms.get(reservation.roomId);
  const isAdmin = role === 'administrador';
  const confirmed = status === 'confirmada';
  const inStay = status === 'en_estancia';
  const now = hotelNow();
  const ready = room?.operationalState === 'lista_para_ocupar';
  const canCheckIn = confirmed && arrival === now.date && ready;
  const canBeNoShow = confirmed && (arrival < now.date || (arrival === now.date && now.time >= '22:00'));

  const button = (kind: Action['kind'], label: string, look = '') => (
    <button className={`b ${look}`} onClick={() => onAction({ kind } as Action)}>
      {label}
    </button>
  );
  return (
    <>
      <Header title={guest.fullName} back="#/reservas">
        <p>
          <span className={`tag ${status}`}>{STATUS[status]}</span>
        </p>
      </Header>
      {confirmed && arrival < now.date && (
        <p className="note warn">
          Debía llegar el {showDate(arrival)}. Cambia las fechas si aún va a venir, o confirma que no se presentó.
        </p>
      )}
      {confirmed && arrival > now.date && (
        <p className="note">
          La entrada se podrá registrar el {showDate(arrival)}. Si llega otro día, cambia antes las fechas.
        </p>
      )}
      {confirmed && arrival === now.date && room !== undefined && !ready && (
        <p className="note warn">
          La habitación {room.number} no está lista. Debe estarlo antes de registrar la entrada.{' '}
          <a href={`#/habitaciones/${room.id}`}>Ver habitación</a>
        </p>
      )}
      {(confirmed || inStay) && (
        <div className="acts">
          {canCheckIn && button('checkIn', 'Registrar entrada', 'p')}
          {confirmed && room === undefined && button('room', 'Asignar habitación', 'p')}
          {inStay && button('checkOut', 'Registrar salida', 'p')}
          {inStay && button('departure', 'Cambiar fecha de salida')}
          {confirmed && button('change', 'Cambiar reserva')}
          {confirmed && room !== undefined && button('room', 'Cambiar habitación')}
          {canBeNoShow && button('noShow', 'No se presentó')}
          {confirmed && isAdmin && button('cancel', 'Cancelar reserva', 'd')}
        </div>
      )}
      <div className="cols">
        <section>
          <h2>Estancia</h2>
          <dl>
            <dt>Habitación</dt>
            <dd>{room?.number ?? 'Sin asignar'}</dd>
            <dt>Tipo</dt>
            <dd>{catalog.types.get(reservation.roomTypeId)?.name}</dd>
            <dt>Entrada</dt>
            <dd>{showDate(arrival)}, desde las 15:00</dd>
            <dt>Salida</dt>
            <dd>{showDate(departure)}, hasta las 12:00</dd>
            <dt>Huéspedes</dt>
            <dd>{reservation.guests}</dd>
            {reservation.checkedInAt !== null && (
              <>
                <dt>Entró</dt>
                <dd>{showInstant(reservation.checkedInAt)}</dd>
              </>
            )}
            {reservation.checkedOutAt !== null && (
              <>
                <dt>Salió</dt>
                <dd>{showInstant(reservation.checkedOutAt)}</dd>
              </>
            )}
            {reservation.cancellationReason !== null && (
              <>
                <dt>Motivo</dt>
                <dd>{reservation.cancellationReason}</dd>
              </>
            )}
          </dl>
        </section>
        <section>
          <h2>Cuenta</h2>
          <dl className="total">
            <dt>Total</dt>
            <dd>{showUsd(saldo.totalUsd)}</dd>
            <dt>Pagado</dt>
            <dd>{showUsd(saldo.netPaidUsd)}</dd>
            {compareUsd(saldo.creditUsd, '0.00') > 0 ? (
              <>
                <dt>Saldo a favor</dt>
                <dd>{showUsd(saldo.creditUsd)}</dd>
              </>
            ) : (
              status !== 'cancelada' &&
              status !== 'no_se_presento' && (
                <>
                  <dt>Pendiente</dt>
                  <dd>{showUsd(saldo.pendingUsd)}</dd>
                </>
              )
            )}
          </dl>
          <div className="acts">
            {compareUsd(saldo.pendingUsd, '0.00') > 0 && button('pay', 'Registrar pago')}
            {isAdmin && compareUsd(saldo.netPaidUsd, '0.00') > 0 && button('refund', 'Registrar reembolso')}
          </div>
          {movements.map(({ id, type, method, reference, reason, recordedAt, amountUsd }) => (
            <div className="row" key={id}>
              <span>
                <b>{movementTypes[type]}</b>
                <small>{[showInstant(recordedAt), method, reference, reason].filter(Boolean).join(' · ')}</small>
              </span>
              <b>
                {type === 'reembolso' && '−'}
                {showUsd(amountUsd)}
              </b>
            </div>
          ))}
        </section>
        <section>
          <h2>Huésped titular</h2>
          <dl>
            <dt>Documento</dt>
            <dd>{guest.identityDocument}</dd>
            <dt>Teléfono</dt>
            <dd>{guest.phone || '—'}</dd>
            <dt>Correo</dt>
            <dd>{guest.email || '—'}</dd>
            <dt>Notas</dt>
            <dd>{guest.notes || '—'}</dd>
          </dl>
          {(confirmed || inStay) && <div className="acts">{button('guest', 'Corregir datos')}</div>}
        </section>
      </div>
    </>
  );
}
