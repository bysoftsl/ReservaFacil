import { useState } from 'react';
import { listAll, loadCatalog, request } from '../api.ts';
import type { Availability, Catalog, Reservation, WaitlistRequest } from '../api.ts';
import { hotelNow, plural, showDate, showUsd } from '../format.ts';
import { Header, Loaded, Sheet, toast, useLoad, useRefreshOnReturn } from '../ui.tsx';

interface Waiting {
  request: WaitlistRequest;
  /** Whether it can be confirmed now, with its price. The API checks it again on confirming (RF-040). */
  totalUsd: string | null;
  note: string;
}

async function loadWaitlist() {
  const { date } = hotelNow();
  const [catalog, { items }] = await Promise.all([
    loadCatalog(),
    listAll<WaitlistRequest>('/solicitudes-en-espera', { status: 'en_espera' }),
  ]);
  // Several requests may ask for the same dates.
  const answers = new Map<string, Promise<Availability>>();
  const availabilityOf = ({ arrival, departure, guests, roomTypeId }: WaitlistRequest) => {
    const query = new URLSearchParams({ arrival, departure, guests: String(guests), roomTypeId }).toString();
    const answer = answers.get(query) ?? request<Availability>('GET', `/disponibilidad?${query}`);
    answers.set(query, answer);
    return answer;
  };
  const waiting = await Promise.all(
    items.map(async (item): Promise<Waiting> => {
      if (item.arrival < date) return { request: item, totalUsd: null, note: 'Su fecha de entrada ya pasó' };
      const option = (await availabilityOf(item)).items.find(({ roomTypeId }) => roomTypeId === item.roomTypeId);
      const fits =
        option !== undefined &&
        option.additionalReservations > 0 &&
        (item.roomId === null || option.rooms.some(({ id }) => id === item.roomId));
      if (!fits) return { request: item, totalUsd: null, note: 'Sin habitación todavía' };
      if (option.totalUsd === null) {
        return {
          request: item,
          totalUsd: null,
          note: 'Hay habitación, pero falta una tarifa. Avisa al administrador.',
        };
      }
      return { request: item, totalUsd: option.totalUsd, note: `Ya hay habitación · ${showUsd(option.totalUsd)}` };
    }),
  );
  return { catalog, waiting };
}

export function WaitlistScreen() {
  const state = useLoad('waitlist', loadWaitlist);
  const [chosen, setChosen] = useState<{ action: 'confirm' | 'withdraw'; waiting: Waiting } | null>(null);
  useRefreshOnReturn(state.reload);
  const close = () => {
    setChosen(null);
    // After a rejection, what was on screen is no longer true.
    state.reload();
  };
  return (
    <>
      <Header title="Lista de espera" back="#/mas">
        <p className="muted">Por orden de llegada. Puedes confirmar cualquiera que tenga habitación.</p>
      </Header>
      <Loaded state={state}>
        {({ catalog, waiting }) => (
          <>
            {waiting.map((item) => (
              <div className="row wrap" key={item.request.id}>
                <span>
                  <b>{item.request.guest.fullName}</b>
                  <small>{describeRequest(item.request, catalog)}</small>
                  {item.request.guest.phone && <small>Tel. {item.request.guest.phone}</small>}
                  <small>{item.note}</small>
                </span>
                <span className="buttons">
                  <button className="b s" onClick={() => setChosen({ action: 'withdraw', waiting: item })}>
                    Retirar
                  </button>
                  <button
                    className="b s p"
                    disabled={item.totalUsd === null}
                    onClick={() => setChosen({ action: 'confirm', waiting: item })}
                  >
                    Confirmar
                  </button>
                </span>
              </div>
            ))}
            {waiting.length === 0 && <p className="note">No hay nadie en espera.</p>}
            {chosen?.action === 'confirm' && (
              <Sheet
                title="Confirmar reserva"
                submit="Confirmar reserva"
                onClose={close}
                onSubmit={async () => {
                  const { id } = chosen.waiting.request;
                  const created = await request<Reservation>('POST', `/solicitudes-en-espera/${id}/confirmar`);
                  toast(
                    created.totalUsd === chosen.waiting.totalUsd
                      ? 'Reserva confirmada'
                      : `Reserva confirmada. El precio cambió: ahora son ${showUsd(created.totalUsd)}`,
                  );
                  location.hash = `#/reservas/${created.id}`;
                }}
              >
                <p>
                  {chosen.waiting.request.guest.fullName}: {describeRequest(chosen.waiting.request, catalog)}. Total:{' '}
                  <strong>{showUsd(chosen.waiting.totalUsd ?? '')}</strong>.
                </p>
                <p className="note">Comprueba antes con el huésped que todavía la quiere.</p>
              </Sheet>
            )}
            {chosen?.action === 'withdraw' && (
              <Sheet
                title="¿Retirar la solicitud?"
                submit="Retirar"
                danger
                onClose={close}
                onSubmit={async () => {
                  await request('POST', `/solicitudes-en-espera/${chosen.waiting.request.id}/retirar`);
                  toast('Solicitud retirada');
                  close();
                }}
              >
                <p>{chosen.waiting.request.guest.fullName} dejará de estar en espera. No se puede deshacer.</p>
              </Sheet>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function describeRequest({ roomId, roomTypeId, arrival, departure, guests }: WaitlistRequest, catalog: Catalog) {
  const type = catalog.types.get(roomTypeId)?.name ?? '';
  const place = roomId === null ? type : `${type}, habitación ${catalog.rooms.get(roomId)?.number}`;
  return `${place} · ${showDate(arrival)} a ${showDate(departure)} · ${plural(guests, 'huésped', 'huéspedes')}`;
}
