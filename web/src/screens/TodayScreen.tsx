import { listAll, loadCatalog, request } from '../api.ts';
import type { Balance, Catalog, ChangeRequest, Notice, Reservation, Role, Room, WaitlistRequest } from '../api.ts';
import { hotelNow, plural, showDate, showUsd } from '../format.ts';
import { Loaded, useLoad, useRefreshOnReturn } from '../ui.tsx';

const noticeTitles: Record<Notice['type'], string> = {
  salida_tardia: 'Salida tardía',
  posible_ausencia: 'Posible ausencia',
  disponibilidad: 'Ya hay habitación',
};

async function loadToday(role: Role) {
  const { date } = hotelNow();
  const [catalog, arrivals, departures, notices, waiting, changes] = await Promise.all([
    loadCatalog(),
    // Without a first date, so that whoever did not arrive on a previous day is not forgotten.
    listAll<Reservation>('/reservas', { status: 'confirmada', arrivalTo: date }),
    listAll<Reservation>('/reservas', { status: 'en_estancia', departureTo: date }),
    listAll<Notice>('/avisos', { status: 'vigente' }),
    listAll<WaitlistRequest>('/solicitudes-en-espera', { status: 'en_espera' }),
    // Only an administrator can see them and decide.
    role === 'administrador'
      ? listAll<ChangeRequest>('/solicitudes-de-cambio', { status: 'pendiente' })
      : { items: [] },
  ]);
  const balances = await Promise.all(
    departures.items.map(({ id }) => request<{ saldo: Balance }>('GET', `/reservas/${id}/movimientos?limit=1`)),
  );
  return {
    date,
    catalog,
    arrivals: arrivals.items,
    departures: departures.items.map((reservation, index) => ({ reservation, saldo: balances[index].saldo })),
    notices: notices.items,
    waiting: waiting.items.length,
    changes: changes.items.length,
  };
}

export function TodayScreen({ role }: { role: Role }) {
  const state = useLoad('today', () => loadToday(role));
  const { reload } = state;
  useRefreshOnReturn(reload);

  return (
    <Loaded state={state}>
      {({ date, catalog, arrivals, departures, notices, waiting, changes }) => {
        const rooms = [...catalog.rooms.values()].filter(({ active }) => active);
        const count = (...states: Room['operationalState'][]) =>
          rooms.filter(({ operationalState }) => states.includes(operationalState)).length;
        return (
          <>
            <header className="top sky">
              <h1>Hoy, {showDate(date, { weekday: 'long', month: 'long' })}</h1>
              <div className="figs">
                <a href="#/habitaciones">
                  <b>
                    {count('ocupada')} de {rooms.length}
                  </b>
                  ocupadas
                </a>
                <a href="#/habitaciones">
                  <b>{count('pendiente_de_limpieza', 'en_limpieza')}</b>
                  por limpiar
                </a>
                <a href="#/espera">
                  <b>{waiting}</b>
                  en espera
                </a>
                <button className="b s" onClick={reload}>
                  Actualizar
                </button>
              </div>
            </header>
            {changes > 0 && (
              <div className="alert">
                <span>
                  <b>{changes === 1 ? 'Un cambio por aprobar' : `${changes} cambios por aprobar`}</b>
                  Recepción espera tu decisión
                </span>
                <a className="b s" href="#/cambios">
                  Revisar
                </a>
              </div>
            )}
            {notices.length > 0 && (
              <section aria-label="Avisos">
                {notices.map((notice) => (
                  <div className="alert" key={notice.id}>
                    <span>
                      <b>{noticeTitles[notice.type]}</b>
                      {describeNotice(notice, catalog)}
                    </span>
                    <a
                      className="b s"
                      href={notice.reservationId === null ? '#/espera' : `#/reservas/${notice.reservationId}`}
                    >
                      Ver
                    </a>
                  </div>
                ))}
              </section>
            )}
            <div className="cols">
              <section>
                <h2>Por llegar: {arrivals.length}</h2>
                {arrivals.map((reservation) => (
                  <Line key={reservation.id} reservation={reservation} catalog={catalog}>
                    {describeArrival(reservation, catalog, date)}
                  </Line>
                ))}
                {arrivals.length === 0 && <p className="note">No queda nadie por llegar.</p>}
              </section>
              <section>
                <h2>Por salir: {departures.length}</h2>
                {departures.map(({ reservation, saldo }) => (
                  <Line key={reservation.id} reservation={reservation} catalog={catalog}>
                    {saldo.pendingUsd === '0.00' ? 'Cuenta pagada' : `Debe ${showUsd(saldo.pendingUsd)}`}
                  </Line>
                ))}
                {departures.length === 0 && <p className="note">No quedan salidas para hoy.</p>}
              </section>
            </div>
          </>
        );
      }}
    </Loaded>
  );
}

function Line({ reservation, catalog, children }: { reservation: Reservation; catalog: Catalog; children: string }) {
  const room = reservation.roomId === null ? undefined : catalog.rooms.get(reservation.roomId);
  return (
    <a className="row" href={`#/reservas/${reservation.id}`}>
      <span className="num">{room?.number ?? '—'}</span>
      <span>
        <b>{reservation.guest.fullName}</b>
        <small>{children}</small>
      </span>
      <span aria-hidden="true">›</span>
    </a>
  );
}

function describeArrival({ arrival, roomId }: Reservation, { rooms }: Catalog, today: string): string {
  if (arrival < today) return `Debía llegar el ${showDate(arrival)}`;
  if (roomId === null) return 'Falta asignar habitación';
  return rooms.get(roomId)?.operationalState === 'lista_para_ocupar'
    ? 'Habitación lista'
    : 'La habitación no está lista';
}

function describeNotice({ stay }: Notice, { types, rooms }: Catalog): string {
  const place =
    stay.roomId === null ? types.get(stay.roomTypeId)?.name : `Habitación ${rooms.get(stay.roomId)?.number}`;
  return `${place ?? ''}, ${showDate(stay.arrival)} a ${showDate(stay.departure)}, ${plural(stay.guests, 'huésped', 'huéspedes')}`;
}
