import { useState } from 'react';
import { ApiError, listAll, loadCatalog, request } from '../api.ts';
import type { Account, Catalog, ChangeRequest, ChangeResult, Reservation } from '../api.ts';
import { plural, showDate, showInstant, showUsd } from '../format.ts';
import { Header, Loaded, Sheet, toast, useLoad, useRefreshOnReturn } from '../ui.tsx';

interface Pending {
  change: ChangeRequest;
  reservation: Reservation;
}

async function loadChanges() {
  const [catalog, accounts, changes] = await Promise.all([
    loadCatalog(),
    listAll<Account>('/usuarios'),
    listAll<ChangeRequest>('/solicitudes-de-cambio', { status: 'pendiente' }),
  ]);
  const pending = await Promise.all(
    changes.items.map(async (change): Promise<Pending> => ({
      change,
      reservation: await request<Reservation>('GET', `/reservas/${change.reservationId}`),
    })),
  );
  return { catalog, names: new Map(accounts.items.map(({ id, username }) => [id, username])), pending };
}

/** RF-032 to RF-035. */
export function ChangesScreen() {
  const state = useLoad('changes', loadChanges);
  const [chosen, setChosen] = useState<{ action: 'approve' | 'cancel' | 'reject'; pending: Pending } | null>(null);
  useRefreshOnReturn(state.reload);
  const close = () => {
    setChosen(null);
    // After a rejection, what was on screen is no longer true.
    state.reload();
  };
  const approve = async (pending: Pending, body: object) => {
    try {
      const result = await request<ChangeResult>('POST', `/solicitudes-de-cambio/${pending.change.id}/aprobar`, body);
      toast(
        result.resultado === 'reserva_actualizada'
          ? `Reserva actualizada. Total: ${showUsd(result.reserva.totalUsd)}`
          : 'Reserva cancelada y solicitud en lista de espera',
      );
      close();
    } catch (error: unknown) {
      if (!(error instanceof ApiError) || error.type !== 'cancelacion-sin-autorizar') throw error;
      setChosen({ action: 'cancel', pending });
    }
  };
  return (
    <>
      <Header title="Cambios por aprobar" back="#/mas">
        <p className="muted">Los pide recepción cuando no hay habitación para un cambio.</p>
      </Header>
      <Loaded state={state}>
        {({ catalog, names, pending }) => (
          <>
            {pending.map((item) => (
              <section key={item.change.id} aria-label={item.reservation.guest.fullName}>
                <h2>
                  <a href={`#/reservas/${item.reservation.id}`}>{item.reservation.guest.fullName}</a>
                </h2>
                <dl>
                  <dt>Ahora</dt>
                  <dd>{describeStay(item.reservation, catalog)}</dd>
                  <dt>Pide</dt>
                  <dd>{describeStay(item.change, catalog)}</dd>
                  <dt>Solicitado por</dt>
                  <dd>
                    {names.get(item.change.requestedBy)}, {showInstant(item.change.requestedAt)}
                  </dd>
                </dl>
                <div className="acts">
                  <button className="b" onClick={() => setChosen({ action: 'reject', pending: item })}>
                    Rechazar
                  </button>
                  <button className="b p" onClick={() => setChosen({ action: 'approve', pending: item })}>
                    Aprobar
                  </button>
                </div>
              </section>
            ))}
            {pending.length === 0 && <p className="note">No hay cambios pendientes.</p>}
            {chosen?.action === 'approve' && (
              <Sheet
                key="approve"
                title="¿Aprobar el cambio?"
                submit="Comprobar y aprobar"
                onClose={close}
                onSubmit={() => approve(chosen.pending, {})}
              >
                <p>
                  Si ya hay habitación, la reserva de {chosen.pending.reservation.guest.fullName} cambiará con las
                  tarifas actuales. Si no la hay, te preguntaremos antes de cambiar nada.
                </p>
              </Sheet>
            )}
            {chosen?.action === 'cancel' && (
              <Sheet
                key="cancel"
                title="Sigue sin haber habitación"
                submit="Cancelar y pasar a espera"
                danger
                onClose={close}
                onSubmit={() => approve(chosen.pending, { cancelarSinDisponibilidad: true })}
              >
                <p>
                  Todavía no ha cambiado nada. Si continúas,{' '}
                  <strong>se cancelará la reserva de {chosen.pending.reservation.guest.fullName}</strong> y el cambio
                  quedará en la lista de espera.
                </p>
              </Sheet>
            )}
            {chosen?.action === 'reject' && (
              <Sheet
                key="reject"
                title="¿Rechazar el cambio?"
                submit="Rechazar"
                danger
                onClose={close}
                onSubmit={async () => {
                  await request('POST', `/solicitudes-de-cambio/${chosen.pending.change.id}/rechazar`);
                  toast('Cambio rechazado. La reserva sigue igual');
                  close();
                }}
              >
                <p>La reserva de {chosen.pending.reservation.guest.fullName} seguirá como estaba.</p>
              </Sheet>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function describeStay(
  { roomId, roomTypeId, arrival, departure, guests }: ChangeRequest | Reservation,
  { types, rooms }: Catalog,
): string {
  const room = roomId === null ? '' : `, habitación ${rooms.get(roomId)?.number}`;
  return `${types.get(roomTypeId)?.name}${room} · ${showDate(arrival)} a ${showDate(departure)} · ${plural(guests, 'huésped', 'huéspedes')}`;
}
