import { useState } from 'react';
import type { FormEvent } from 'react';
import { listAll, loadCatalog, onSessionChange, searchReservations } from '../api.ts';
import type { Reservation, ReservationStatus } from '../api.ts';
import { addDays, hotelNow, showDate } from '../format.ts';
import { Field, Header, Loaded, STATUS, textOf, useLoad } from '../ui.tsx';

interface Filters {
  status: ReservationStatus | 'todas';
  text: string;
  arrivalFrom: string;
  arrivalTo: string;
}

const MAX = 300;
const open: Filters['status'][] = ['confirmada', 'en_estancia'];
const initial: Filters = { status: 'confirmada', text: '', arrivalFrom: '', arrivalTo: '' };
// Kept while the session lasts, so that coming back from a reservation shows the same list.
let remembered = initial;
onSessionChange(() => (remembered = initial));

const labels: [Filters['status'], string][] = [
  ['confirmada', 'Confirmadas'],
  ['en_estancia', 'En estancia'],
  ['finalizada', 'Finalizadas'],
  ['no_se_presento', 'Ausencias'],
  ['cancelada', 'Canceladas'],
  ['todas', 'Todas'],
];

export function ReservationsScreen() {
  const [filters, setFilters] = useState(remembered);
  const apply = (next: Filters) => {
    remembered = next;
    setFilters(next);
  };
  const choose = (status: Filters['status']) => {
    // The past only grows: it starts with the last month, in sight and editable.
    const arrivalFrom = open.includes(status) || filters.text !== '' ? '' : addDays(hotelNow().date, -30);
    apply({ ...filters, status, arrivalFrom, arrivalTo: '' });
  };
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = textOf(form, 'text');
    const dates = { arrivalFrom: textOf(form, 'arrivalFrom'), arrivalTo: textOf(form, 'arrivalTo') };
    // A guest is looked for in any state; the dates, only if they have been changed by hand.
    if (text !== '' && text !== filters.text) {
      const changed = dates.arrivalFrom !== filters.arrivalFrom || dates.arrivalTo !== filters.arrivalTo;
      apply({ status: 'todas', text, ...(changed ? dates : { arrivalFrom: '', arrivalTo: '' }) });
    } else apply({ ...filters, text, ...dates });
  };

  const state = useLoad(JSON.stringify(filters), async () => {
    const { text, status, arrivalFrom, arrivalTo } = filters;
    const given = { status: status === 'todas' ? undefined : status, arrivalFrom, arrivalTo };
    const [catalog, found] = await Promise.all([
      loadCatalog(),
      text === '' ? listAll<Reservation>('/reservas', given, MAX) : searchReservations(text, given, MAX),
    ]);
    const direction = open.includes(status) ? 1 : -1;
    const items = found.items.sort((a, b) => direction * a.arrival.localeCompare(b.arrival));
    return { catalog, items, more: found.more };
  });

  return (
    <>
      <Header title="Reservas" />
      <form className="search" role="search" onSubmit={search} key={JSON.stringify(filters)}>
        <Field label="Buscar">
          <input
            name="text"
            type="search"
            maxLength={100}
            defaultValue={filters.text}
            placeholder="Nombre, documento o habitación"
            autoComplete="off"
          />
        </Field>
        <Field label="Entrada desde">
          <input name="arrivalFrom" type="date" defaultValue={filters.arrivalFrom} />
        </Field>
        <Field label="Entrada hasta">
          <input name="arrivalTo" type="date" defaultValue={filters.arrivalTo} />
        </Field>
        <button className="b">Buscar</button>
      </form>
      <div className="chips">
        {labels.map(([status, label]) => (
          <button key={status} aria-pressed={filters.status === status} onClick={() => choose(status)}>
            {label}
          </button>
        ))}
      </div>
      <Loaded state={state}>
        {({ catalog, items, more }) => (
          <>
            {more && <p className="note warn">Hay más de {MAX} reservas. Acota las fechas para verlas todas.</p>}
            {items.map(({ id, guest, roomTypeId, roomId, arrival, departure, status }) => (
              <a className="row" href={`#/reservas/${id}`} key={id}>
                <span>
                  <b>{guest.fullName}</b>
                  <small>
                    {catalog.types.get(roomTypeId)?.name} ·{' '}
                    {roomId === null ? 'Sin habitación' : `Hab. ${catalog.rooms.get(roomId)?.number}`} ·{' '}
                    {showDate(arrival)} a {showDate(departure)}
                  </small>
                </span>
                <span className={`tag ${status}`}>{STATUS[status]}</span>
              </a>
            ))}
            {items.length === 0 && <p className="note">No hay reservas con esos filtros.</p>}
          </>
        )}
      </Loaded>
    </>
  );
}
