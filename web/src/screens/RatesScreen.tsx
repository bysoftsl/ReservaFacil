import { useState } from 'react';
import { ApiError, listAll, loadCatalog, request } from '../api.ts';
import type { Rate, Role, RoomType } from '../api.ts';
import { addDays, compareUsd, countNights, hotelNow, parseUsd, plural, showDate, showUsd } from '../format.ts';
import { Field, Header, Loaded, Sheet, textOf, toast, useLoad } from '../ui.tsx';

const NIGHTS = 28;
/** A night without a rate, where a range can start, or a rate to change. */
type Editing = { night: string } | { rate: Rate };

export function RatesScreen({ role }: { role: Role }) {
  const isAdmin = role === 'administrador';
  const state = useLoad('types', async () =>
    [...(await loadCatalog()).types.values()]
      .filter(({ active }) => active)
      .sort((a, b) => a.name.localeCompare(b.name, 'es')),
  );
  const [chosen, setChosen] = useState('');
  return (
    <>
      <Header title="Tarifas" back="#/mas">
        <p className="muted">
          {isAdmin
            ? 'Precio de cada noche, sin impuestos. Toca una para cambiarla.'
            : 'Precio de cada noche, sin impuestos.'}
        </p>
      </Header>
      <Loaded state={state}>
        {(types) => {
          const type = types.find(({ id }) => id === chosen) ?? types.at(0);
          if (type === undefined) return <p className="note">Todavía no hay tipos de habitación.</p>;
          return (
            <>
              <div className="chips">
                {types.map(({ id, name }) => (
                  <button key={id} aria-pressed={id === type.id} onClick={() => setChosen(id)}>
                    {name}
                  </button>
                ))}
              </div>
              <Calendar type={type} isAdmin={isAdmin} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Calendar({ type, isAdmin }: { type: RoomType; isAdmin: boolean }) {
  const { date: today } = hotelNow();
  const [from, setFrom] = useState(today);
  const [editing, setEditing] = useState<Editing | null>(null);
  const to = addDays(from, NIGHTS);
  const state = useLoad(`${type.id} ${from}`, async () => {
    const { items } = await listAll<Rate>('/tarifas', { roomTypeId: type.id, from, to });
    return new Map(items.map((rate) => [rate.night, rate]));
  });
  const close = () => {
    setEditing(null);
    state.reload();
  };
  const nights = Array.from({ length: NIGHTS }, (_, index) => addDays(from, index));
  const previous = addDays(from, -NIGHTS);
  return (
    <>
      <div className="period">
        <button
          className="b s"
          aria-label="Semanas anteriores"
          disabled={from <= today}
          onClick={() => setFrom(previous < today ? today : previous)}
        >
          ←
        </button>
        <b>
          {showDate(from, { weekday: undefined })} a{' '}
          {showDate(addDays(to, -1), { weekday: undefined, year: 'numeric' })}
        </b>
        <button className="b s" aria-label="Semanas siguientes" onClick={() => setFrom(to)}>
          →
        </button>
      </div>
      <Loaded state={state}>
        {(rates) => (
          <>
            <div className="cal">
              {nights.map((night) => {
                const rate = rates.get(night);
                const content = (
                  <>
                    <small>{showDate(night, { month: undefined })}</small>
                    <b>{rate === undefined ? '—' : <Price amount={rate.amountUsd} />}</b>
                  </>
                );
                const look = rate === undefined ? 'missing' : undefined;
                return isAdmin ? (
                  <button
                    key={night}
                    className={look}
                    aria-label={`${showDate(night)}: ${rate === undefined ? 'sin tarifa' : showUsd(rate.amountUsd)}`}
                    onClick={() => setEditing(rate === undefined ? { night } : { rate })}
                  >
                    {content}
                  </button>
                ) : (
                  <div key={night} className={look}>
                    {content}
                  </div>
                );
              })}
            </div>
            {rates.size < NIGHTS && (
              <p className="note warn">Las noches con «—» no tienen tarifa y no se pueden reservar.</p>
            )}
            {isAdmin && (
              <div className="acts">
                <button
                  className="b p"
                  onClick={() => setEditing({ night: nights.find((night) => !rates.has(night)) ?? to })}
                >
                  Poner tarifa a varias noches
                </button>
              </div>
            )}
          </>
        )}
      </Loaded>
      {editing !== null &&
        ('rate' in editing ? (
          <RateSheet type={type} rate={editing.rate} onClose={close} />
        ) : (
          <RangeSheet type={type} night={editing.night} onClose={close} />
        ))}
    </>
  );
}

/** A long price breaks before the cents, and never inside the figure. */
function Price({ amount }: { amount: string }) {
  const [units, cents] = showUsd(amount).split('.');
  if (cents === '00') return units;
  return (
    <>
      {units}
      <wbr />.{cents}
    </>
  );
}

function RateSheet({ type, rate, onClose }: { type: RoomType; rate: Rate; onClose: () => void }) {
  return (
    <Sheet
      title={`Tarifa del ${showDate(rate.night)}`}
      submit="Guardar"
      onClose={onClose}
      onSubmit={async (form) => {
        const amountUsd = readAmount(form);
        if (amountUsd === rate.amountUsd) throw new ApiError('No has cambiado el precio.');
        await request('PATCH', `/tarifas/${rate.id}`, { amountUsd });
        toast('Tarifa cambiada');
        onClose();
      }}
    >
      <p>{type.name}. No cambia el precio de las reservas ya confirmadas.</p>
      <AmountField amount={rate.amountUsd} />
    </Sheet>
  );
}

interface Range {
  startsOn: string;
  /** Left out, as in the API. */
  endsOn: string;
  amountUsd: string;
}

function RangeSheet({ type, night, onClose }: { type: RoomType; night: string; onClose: () => void }) {
  const [conflict, setConflict] = useState<{ range: Range; existing: Rate[] } | null>(null);
  const save = async (range: Range, replace: object) => {
    const body = { roomTypeId: type.id, ...range, ...replace };
    const { items } = await request<{ items: Rate[] }>('POST', '/tarifas/rango', body);
    toast(`Tarifa puesta en ${plural(items.length, 'noche', 'noches')}`);
    onClose();
  };
  if (conflict !== null) {
    const { range, existing } = conflict;
    const prices = existing.map(({ amountUsd }) => amountUsd).sort(compareUsd);
    const [lowest, highest] = [prices[0], prices[prices.length - 1]];
    return (
      <Sheet
        title="Ya hay noches con tarifa"
        submit="Cambiar el precio"
        onClose={onClose}
        onSubmit={() => save(range, { reemplazar: true })}
      >
        <p>
          Todavía no ha cambiado nada. De las {plural(countNights(range.startsOn, range.endsOn), 'noche', 'noches')} del{' '}
          {showDate(range.startsOn)} al {showDate(addDays(range.endsOn, -1))},{' '}
          <strong>
            {existing.length} ya {existing.length === 1 ? 'tiene' : 'tienen'} tarifa
          </strong>
          : {lowest === highest ? showUsd(lowest) : `entre ${showUsd(lowest)} y ${showUsd(highest)}`}.
        </p>
        <p className="note">
          Si continúas, todas quedarán a {showUsd(range.amountUsd)}. Las reservas ya confirmadas conservan su precio.
        </p>
      </Sheet>
    );
  }
  return (
    <Sheet
      key="range"
      title="Poner tarifa"
      submit="Guardar"
      onClose={onClose}
      onSubmit={async (form) => {
        const startsOn = textOf(form, 'first');
        const last = textOf(form, 'last');
        if (last < startsOn) throw new ApiError('La última noche no puede ser anterior a la primera.');
        const range = { startsOn, endsOn: addDays(last, 1), amountUsd: readAmount(form) };
        try {
          await save(range, {});
        } catch (error: unknown) {
          if (!(error instanceof ApiError) || error.type !== 'tarifas-existentes') throw error;
          const { items } = await listAll<Rate>('/tarifas', { roomTypeId: type.id, from: startsOn, to: range.endsOn });
          setConflict({ range, existing: items });
        }
      }}
    >
      <p>
        {type.name}: el mismo precio para todas las noches. Si alguna ya tiene tarifa, te preguntaremos antes de
        cambiarla.
      </p>
      <div className="pair">
        <Field label="Primera noche">
          <input name="first" type="date" required min={hotelNow().date} defaultValue={night} />
        </Field>
        <Field label="Última noche">
          <input name="last" type="date" required min={hotelNow().date} defaultValue={night} />
        </Field>
      </div>
      <AmountField />
    </Sheet>
  );
}

function AmountField({ amount }: { amount?: string }) {
  return (
    <Field label="Precio por noche en USD">
      <input name="amount" inputMode="decimal" required autoComplete="off" defaultValue={amount} />
    </Field>
  );
}

function readAmount(form: FormData): string {
  const amount = parseUsd(textOf(form, 'amount'));
  if (amount === null) throw new ApiError('Escribe un precio mayor que cero, como 80 o 80,50.');
  return amount;
}
