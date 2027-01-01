import { useState } from 'react';
import { ApiError, request } from '../api.ts';
import type { Availability, CreatedReservation, Reservation } from '../api.ts';
import { addDays, countNights, hotelNow, plural, showDate, showUsd } from '../format.ts';
import { Field, Header, Loaded, toast, useAction, useLoad } from '../ui.tsx';
import { GuestFields, readGuest } from './ReservationActions.tsx';

type Option = Availability['items'][number];
interface Stay {
  arrival: string;
  departure: string;
  guests: number;
}

const MAX_NIGHTS = 90;
const steps = ['Fechas', 'Huésped', 'Confirmar'];

export function NewReservationScreen() {
  const [step, setStep] = useState(1);
  const [stay, setStay] = useState<Stay>(() => {
    const { date } = hotelNow();
    return { arrival: date, departure: addDays(date, 1), guests: 2 };
  });
  const [option, setOption] = useState<Option | null>(null);
  const [roomId, setRoomId] = useState('');
  const [guest, setGuest] = useState<Reservation['guest']>();
  const [waiting, setWaiting] = useState<CreatedReservation | null>(null);
  const go = (next: number) => {
    setStep(next);
    scrollTo(0, 0);
  };
  const restart = () => {
    setOption(null);
    setRoomId('');
    setGuest(undefined);
    setWaiting(null);
    go(1);
  };

  if (waiting !== null) {
    return (
      <>
        <Header title="En lista de espera" />
        <p>
          No hay habitación para {waiting.guest.fullName} del {showDate(waiting.arrival)} al{' '}
          {showDate(waiting.departure)}. La solicitud está guardada y verás un aviso en «Hoy» cuando quede una libre.
        </p>
        <p className="note warn">Todavía no es una reserva: no confirmes la estancia al huésped.</p>
        <div className="acts">
          <button className="b p" onClick={restart}>
            Nueva reserva
          </button>
          <a className="b" href="#/espera">
            Ver lista de espera
          </a>
        </div>
      </>
    );
  }
  return (
    <div className="narrow">
      <Header title="Nueva reserva">
        {option !== null && step > 1 && (
          <p>
            {option.name}, {showDate(stay.arrival)} a {showDate(stay.departure)},{' '}
            {plural(stay.guests, 'huésped', 'huéspedes')}
          </p>
        )}
      </Header>
      <ol className="steps">
        {steps.map((name, index) => (
          <li key={name} className={index < step ? 'on' : ''} aria-current={index + 1 === step ? 'step' : undefined}>
            {name}
          </li>
        ))}
      </ol>
      {step === 1 && (
        <StayStep
          stay={stay}
          onChange={setStay}
          onChoose={(chosen) => {
            setOption(chosen);
            setRoomId('');
            go(2);
          }}
        />
      )}
      {step === 2 && option !== null && (
        <GuestStep
          option={option}
          roomId={roomId}
          guest={guest}
          onBack={() => go(1)}
          onNext={(chosenRoom, data) => {
            setRoomId(chosenRoom);
            setGuest(data);
            go(3);
          }}
        />
      )}
      {step === 3 && option !== null && guest !== undefined && (
        <ConfirmStep
          stay={stay}
          option={option}
          roomId={roomId}
          guest={guest}
          onBack={() => go(2)}
          onWaiting={setWaiting}
        />
      )}
    </div>
  );
}

function problemOf({ arrival, departure, guests }: Stay): string | null {
  if (arrival === '' || departure === '') return 'Elige las dos fechas.';
  if (arrival < hotelNow().date) return 'La entrada no puede ser una fecha pasada.';
  if (departure <= arrival) return 'La salida debe ser posterior a la entrada.';
  if (countNights(arrival, departure) > MAX_NIGHTS) return `La estancia no puede superar ${MAX_NIGHTS} noches.`;
  if (!Number.isInteger(guests) || guests < 1 || guests > 99) return 'Indica cuántos huéspedes son.';
  return null;
}

function StayStep({
  stay,
  onChange,
  onChoose,
}: {
  stay: Stay;
  onChange: (stay: Stay) => void;
  onChoose: (option: Option) => void;
}) {
  const { date } = hotelNow();
  const problem = problemOf(stay);
  return (
    <>
      <div className="pair">
        <Field label="Entrada">
          <input
            type="date"
            min={date}
            value={stay.arrival}
            onChange={({ target: { value } }) =>
              onChange({
                ...stay,
                arrival: value,
                departure: value !== '' && stay.departure <= value ? addDays(value, 1) : stay.departure,
              })
            }
          />
        </Field>
        <Field label="Salida">
          <input
            type="date"
            min={date}
            value={stay.departure}
            onChange={({ target }) => onChange({ ...stay, departure: target.value })}
          />
        </Field>
        <Field label="Huéspedes">
          <input
            type="number"
            min={1}
            max={99}
            value={stay.guests || ''}
            onChange={({ target }) => onChange({ ...stay, guests: Number(target.value) })}
          />
        </Field>
      </div>
      {problem === null ? <Options stay={stay} onChoose={onChoose} /> : <p className="note warn">{problem}</p>}
    </>
  );
}

function Options({ stay, onChoose }: { stay: Stay; onChoose: (option: Option) => void }) {
  const query = new URLSearchParams({ ...stay, guests: String(stay.guests) }).toString();
  const state = useLoad(query, () => request<Availability>('GET', `/disponibilidad?${query}`));
  return (
    <Loaded state={state}>
      {({ items }) =>
        items.length === 0 ? (
          <p className="note">Ningún tipo de habitación admite tantos huéspedes.</p>
        ) : (
          items.map((option) => {
            const free = option.additionalReservations > 0;
            return (
              <div className="row" key={option.roomTypeId}>
                <span>
                  <b>{option.name}</b>
                  <small>{describeOption(option)}</small>
                </span>
                <button
                  className={free ? 'b s p' : 'b s'}
                  disabled={free && option.totalUsd === null}
                  onClick={() => onChoose(option)}
                >
                  {free ? 'Elegir' : 'Poner en espera'}
                </button>
              </div>
            );
          })
        )
      }
    </Loaded>
  );
}

function describeOption({ additionalReservations, totalUsd, rateProblems }: Option): string {
  if (additionalReservations === 0) return 'Sin habitación en esas fechas';
  if (totalUsd === null) {
    return `Falta la tarifa de ${plural(rateProblems.length, 'noche', 'noches')}, desde el ${showDate(rateProblems[0].night)}. Avisa al administrador.`;
  }
  return `${plural(additionalReservations, 'libre', 'libres')} · ${showUsd(totalUsd)} en total`;
}

function GuestStep({
  option,
  roomId,
  guest,
  onBack,
  onNext,
}: {
  option: Option;
  roomId: string;
  guest?: Reservation['guest'];
  onBack: () => void;
  onNext: (roomId: string, guest: Reservation['guest']) => void;
}) {
  const { error, run } = useAction();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void run(async () => onNext(String(form.get('room') ?? ''), readGuest(form)));
      }}
    >
      {option.additionalReservations === 0 ? (
        <p className="note warn">No hay habitación. Guardaremos la solicitud en la lista de espera.</p>
      ) : (
        <Field label="Habitación">
          <select name="room" defaultValue={roomId}>
            <option value="">Asignar más tarde</option>
            {option.rooms.map(({ id, number, location }) => (
              <option key={id} value={id}>
                {number} · {location}
              </option>
            ))}
          </select>
        </Field>
      )}
      <GuestFields guest={guest} />
      {error !== '' && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="acts">
        <button type="button" className="b" onClick={onBack}>
          Atrás
        </button>
        <button className="b p">Revisar</button>
      </div>
    </form>
  );
}

function ConfirmStep({
  stay,
  option,
  roomId,
  guest,
  onBack,
  onWaiting,
}: {
  stay: Stay;
  option: Option;
  roomId: string;
  guest: Reservation['guest'];
  onBack: () => void;
  onWaiting: (created: CreatedReservation) => void;
}) {
  const { busy, error, run } = useAction();
  const free = option.additionalReservations > 0;
  const save = () =>
    run(async () => {
      const created = await request<CreatedReservation>('POST', '/reservas', {
        ...stay,
        ...(roomId === '' ? { roomTypeId: option.roomTypeId } : { roomId }),
        guest,
      });
      if (created.resultado === 'solicitud_en_espera') return onWaiting(created);
      if (!('totalUsd' in created)) throw new ApiError('La respuesta del servidor no es válida.');
      const expected = option.totalUsd;
      toast(
        created.totalUsd === expected
          ? 'Reserva confirmada'
          : `Reserva confirmada. El precio cambió: ahora son ${showUsd(created.totalUsd)}`,
      );
      location.hash = `#/reservas/${created.id}`;
    });
  const room = option.rooms.find(({ id }) => id === roomId);
  return (
    <>
      <section>
        <h2>{guest.fullName}</h2>
        <dl>
          <dt>Documento</dt>
          <dd>{guest.identityDocument}</dd>
          <dt>Estancia</dt>
          <dd>
            {showDate(stay.arrival)} a {showDate(stay.departure)}
          </dd>
          <dt>Habitación</dt>
          <dd>{free ? `${option.name}, ${room?.number ?? 'por asignar'}` : option.name}</dd>
          <dt>Huéspedes</dt>
          <dd>{stay.guests}</dd>
        </dl>
      </section>
      {free && option.totalUsd !== null && option.baseAmountUsd !== null && (
        <section>
          <h2>Importe</h2>
          <dl className="total">
            <dt>{plural(countNights(stay.arrival, stay.departure), 'noche', 'noches')}</dt>
            <dd>{showUsd(option.baseAmountUsd)}</dd>
            {option.concepts.map(({ ruleId, name, amountUsd }) => (
              <div key={ruleId}>
                <dt>{name}</dt>
                <dd>{showUsd(amountUsd)}</dd>
              </div>
            ))}
            <dt>Total</dt>
            <dd>{showUsd(option.totalUsd)}</dd>
          </dl>
        </section>
      )}
      {error !== '' && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="acts">
        <button className="b" disabled={busy} onClick={onBack}>
          Atrás
        </button>
        <button className="b p" disabled={busy} onClick={() => void save()}>
          {busy ? 'Guardando…' : free ? 'Confirmar reserva' : 'Guardar en lista de espera'}
        </button>
      </div>
    </>
  );
}
