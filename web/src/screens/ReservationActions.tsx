import { ApiError, request } from '../api.ts';
import type { Availability, Balance, Catalog, ChangeResult, Reservation, Role } from '../api.ts';
import { compareUsd, hotelNow, parseUsd, showDate, showUsd } from '../format.ts';
import { Field, Loaded, Sheet, textOf, useLoad } from '../ui.tsx';

export type Action =
  | {
      kind: 'checkIn' | 'checkOut' | 'departure' | 'room' | 'change' | 'noShow' | 'cancel' | 'pay' | 'refund' | 'guest';
    }
  /** An administrator has to confirm that this change cancels the reservation. */
  | { kind: 'cancelByChange'; change: object };

interface ActionProps {
  catalog: Catalog;
  reservation: Reservation;
  saldo: Balance;
  role: Role;
  onClose: () => void;
  onDone: (message: string) => void;
  onAction: (action: Action) => void;
}

const WHEN_NO_ROOM: Record<Role, string> = {
  administrador: 'Si no hay habitación, te preguntaremos antes de cambiar nada.',
  recepcionista:
    'Si no hay habitación, el cambio se enviará al administrador para que lo apruebe. Mientras tanto, la reserva sigue igual.',
};

export function ActionSheet({ action, ...props }: ActionProps & { action: Action }) {
  const { reservation, saldo, catalog, onClose, onDone, onAction } = props;
  const { guest, arrival, departure } = reservation;
  const path = `/reservas/${reservation.id}`;
  const room = reservation.roomId === null ? undefined : catalog.rooms.get(reservation.roomId);

  /** Sends a change, which can end in three ways (RF-029, RF-032 and RF-035). */
  const change = async (body: object) => {
    try {
      const result = await request<ChangeResult>('PATCH', path, body);
      onDone(
        result.resultado === 'reserva_actualizada'
          ? 'Reserva actualizada'
          : result.resultado === 'cambio_pendiente'
            ? 'No hay habitación: el cambio espera la aprobación del administrador'
            : 'Reserva cancelada y solicitud en lista de espera',
      );
    } catch (error: unknown) {
      if (!(error instanceof ApiError) || error.type !== 'cancelacion-sin-autorizar') throw error;
      onAction({ kind: 'cancelByChange', change: body });
    }
  };

  switch (action.kind) {
    case 'checkIn': {
      const { time } = hotelNow();
      const early = time < '15:00';
      return (
        <Sheet
          title="Registrar entrada"
          submit="Registrar entrada"
          onClose={onClose}
          onSubmit={async (form) => {
            await request('POST', `${path}/check-in`, form.has('early') ? { anticipado: true } : {});
            onDone('Entrada registrada');
          }}
        >
          <p>
            {guest.fullName} entra en la habitación {room?.number}.
          </p>
          {early && (
            <label className="check">
              <input type="checkbox" name="early" required />
              Son las {time} y la entrada es desde las 15:00. Autorizo la entrada anticipada.
            </label>
          )}
        </Sheet>
      );
    }
    case 'checkOut':
      return (
        <Sheet
          title="Registrar salida"
          submit="Registrar salida"
          onClose={onClose}
          onSubmit={async (form) => {
            await request('POST', `${path}/check-out`, { operationalState: form.get('state') });
            onDone('Salida registrada');
          }}
        >
          <p>
            {guest.fullName} deja la habitación {room?.number}.
          </p>
          {compareUsd(saldo.pendingUsd, '0.00') > 0 && (
            <p className="note warn">
              Quedan por pagar {showUsd(saldo.pendingUsd)}. Puedes registrar la salida igualmente.
            </p>
          )}
          {departure > hotelNow().date && (
            <p className="note">
              Sale antes del {showDate(departure)}. Se liberan las noches restantes, sin cambiar el importe.
            </p>
          )}
          <Field label="La habitación queda">
            <select name="state">
              <option value="pendiente_de_limpieza">Por limpiar</option>
              <option value="en_limpieza">En limpieza</option>
            </select>
          </Field>
        </Sheet>
      );
    case 'departure':
      return (
        <Sheet
          title="Cambiar fecha de salida"
          submit="Guardar"
          onClose={onClose}
          onSubmit={async (form) => {
            const next = textOf(form, 'departure');
            if (next === departure) throw new ApiError('Elige una fecha distinta.');
            await change({ departure: next });
          }}
        >
          <p>Solo se guardará si la habitación {room?.number} está libre. El total se recalcula.</p>
          <Field label="Nueva salida">
            <input name="departure" type="date" required min={hotelNow().date} defaultValue={departure} />
          </Field>
        </Sheet>
      );
    case 'room':
      return <RoomSheet {...props} change={change} />;
    case 'change':
      return <ChangeSheet {...props} change={change} />;
    case 'cancelByChange':
      return (
        <Sheet
          title="No hay habitación"
          submit="Cancelar y pasar a espera"
          danger
          onClose={onClose}
          onSubmit={() => change({ ...action.change, cancelarSinDisponibilidad: true })}
        >
          <p>
            Todavía no ha cambiado nada. Si continúas, <strong>se cancelará la reserva de {guest.fullName}</strong> y el
            cambio quedará en la lista de espera.
          </p>
        </Sheet>
      );
    case 'noShow':
      return (
        <Sheet
          title="¿No se presentó?"
          submit="Confirmar ausencia"
          danger
          onClose={onClose}
          onSubmit={async () => {
            await request('POST', `${path}/confirmar-ausencia`);
            onDone('Ausencia confirmada');
          }}
        >
          <p>La reserva de {guest.fullName} se cerrará y sus noches quedarán libres. No se puede deshacer.</p>
        </Sheet>
      );
    case 'cancel':
      return (
        <Sheet
          title="¿Cancelar la reserva?"
          submit="Cancelar reserva"
          danger
          onClose={onClose}
          onSubmit={async (form) => {
            const reason = textOf(form, 'reason');
            await request('POST', `${path}/cancelar`, reason === '' ? {} : { reason });
            onDone('Reserva cancelada');
          }}
        >
          <p>
            Es la de {guest.fullName}, del {showDate(arrival)} al {showDate(departure)}. No se puede deshacer.
          </p>
          {compareUsd(saldo.netPaidUsd, '0.00') > 0 && (
            <p className="note warn">
              Ha pagado {showUsd(saldo.netPaidUsd)}. Si se le devuelve dinero, registra después el reembolso.
            </p>
          )}
          <Field label="Motivo" hint="opcional">
            <input name="reason" maxLength={500} autoComplete="off" />
          </Field>
        </Sheet>
      );
    case 'pay':
      return (
        <Sheet
          title="Registrar pago"
          submit="Registrar pago"
          onClose={onClose}
          onSubmit={async (form) => {
            const amountUsd = readAmount(form);
            const difference = compareUsd(amountUsd, saldo.pendingUsd);
            if (difference > 0) throw new ApiError(`No puede superar lo pendiente: ${showUsd(saldo.pendingUsd)}.`);
            const partial = reservation.status === 'confirmada' ? 'anticipo' : 'pago_parcial';
            await request('POST', `${path}/movimientos`, {
              type: difference === 0 ? 'pago_completo' : partial,
              amountUsd,
              ...readPayment(form),
            });
            onDone(`Pago de ${showUsd(amountUsd)} registrado`);
          }}
        >
          <p>
            Pendiente: <strong>{showUsd(saldo.pendingUsd)}</strong>. Anota solo dinero ya cobrado, y nunca números de
            tarjeta.
          </p>
          <PaymentFields amount={saldo.pendingUsd} />
        </Sheet>
      );
    case 'refund':
      return (
        <Sheet
          title="Registrar reembolso"
          submit="Registrar reembolso"
          onClose={onClose}
          onSubmit={async (form) => {
            const amountUsd = readAmount(form);
            if (compareUsd(amountUsd, saldo.netPaidUsd) > 0) {
              throw new ApiError(`No puede superar lo pagado: ${showUsd(saldo.netPaidUsd)}.`);
            }
            const reason = textOf(form, 'reason');
            if (reason === '') throw new ApiError('Escribe el motivo.');
            await request('POST', `${path}/movimientos`, {
              type: 'reembolso',
              amountUsd,
              ...readPayment(form),
              reason,
            });
            onDone(`Reembolso de ${showUsd(amountUsd)} registrado`);
          }}
        >
          <p>
            Solo anota una devolución ya hecha. Máximo: <strong>{showUsd(saldo.netPaidUsd)}</strong>.
          </p>
          <PaymentFields amount="" />
          <Field label="Motivo">
            <input name="reason" required maxLength={500} autoComplete="off" />
          </Field>
        </Sheet>
      );
    case 'guest':
      return (
        <Sheet
          title="Corregir datos del huésped"
          submit="Guardar"
          onClose={onClose}
          onSubmit={async (form) => {
            const next = readGuest(form);
            const entries = Object.entries(next).filter(([name, value]) => guest[name as keyof typeof next] !== value);
            if (entries.length === 0) throw new ApiError('No has cambiado ningún dato.');
            await request('PATCH', `${path}/huesped`, Object.fromEntries(entries));
            onDone('Datos guardados');
          }}
        >
          <GuestFields guest={guest} />
        </Sheet>
      );
  }
}

type ChangeProps = ActionProps & { change: (body: object) => Promise<void> };

function RoomSheet({ reservation, catalog, role, change, onClose, onDone }: ChangeProps) {
  const { id, roomId, roomTypeId, guests, arrival, departure } = reservation;
  const { date } = hotelNow();
  const free = useLoad(id, async () => {
    const from = arrival < date ? date : arrival;
    if (departure <= from) return new Set<string>();
    const query = new URLSearchParams({ arrival: from, departure, guests: String(guests), roomTypeId });
    const { items } = await request<Availability>('GET', `/disponibilidad?${query}`);
    return new Set(items.flatMap(({ rooms }) => rooms.map((room) => room.id)));
  });
  const candidates = [...catalog.rooms.values()].filter(
    (room) => room.active && room.roomTypeId === roomTypeId && room.capacity >= guests && room.id !== roomId,
  );
  return (
    <Sheet
      title={roomId === null ? 'Asignar habitación' : 'Cambiar habitación'}
      submit={roomId === null ? 'Asignar' : 'Cambiar'}
      onClose={onClose}
      onSubmit={async (form) => {
        const next = textOf(form, 'room');
        if (next === '') throw new ApiError('Elige una habitación.');
        if (roomId !== null) return change({ roomId: next });
        await request('PUT', `/reservas/${id}/habitacion`, { roomId: next });
        onDone(`Habitación ${catalog.rooms.get(next)?.number} asignada`);
      }}
    >
      {roomId !== null && <p>{WHEN_NO_ROOM[role]}</p>}
      <Loaded state={free}>
        {(ids) => (
          <Field label="Habitación">
            <select name="room" required defaultValue="">
              <option value="" disabled>
                Elige una
              </option>
              {/* This same reservation may be what takes the last one, so the others can be tried as well. */}
              {candidates
                .sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)))
                .map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.number} · {ids.has(room.id) ? 'libre' : 'puede no estar libre'}
                    {arrival <= date && room.operationalState !== 'lista_para_ocupar' && ', sin preparar'}
                  </option>
                ))}
            </select>
          </Field>
        )}
      </Loaded>
    </Sheet>
  );
}

function ChangeSheet({ reservation, catalog, role, change, onClose }: ChangeProps) {
  const { arrival, departure, guests, roomTypeId, roomId } = reservation;
  const { date } = hotelNow();
  return (
    <Sheet
      title="Cambiar reserva"
      submit="Comprobar y guardar"
      onClose={onClose}
      onSubmit={async (form) => {
        const next = { arrival: textOf(form, 'arrival'), departure: textOf(form, 'departure') };
        if (next.departure <= next.arrival) throw new ApiError('La salida debe ser posterior a la entrada.');
        const type = textOf(form, 'type');
        const body = {
          ...(next.arrival !== arrival && { arrival: next.arrival }),
          ...(next.departure !== departure && { departure: next.departure }),
          ...(Number(form.get('guests')) !== guests && { guests: Number(form.get('guests')) }),
          ...((type !== roomTypeId || form.has('anyRoom')) && { roomTypeId: type }),
        };
        if (Object.keys(body).length === 0) throw new ApiError('No has cambiado ningún dato.');
        await change(body);
      }}
    >
      <p>El total se recalcula si cambian las fechas o el tipo. {WHEN_NO_ROOM[role]}</p>
      <div className="pair">
        <Field label="Entrada">
          <input name="arrival" type="date" required min={arrival < date ? arrival : date} defaultValue={arrival} />
        </Field>
        <Field label="Salida">
          <input name="departure" type="date" required min={date} defaultValue={departure} />
        </Field>
        <Field label="Tipo">
          <select name="type" defaultValue={roomTypeId}>
            {[...catalog.types.values()]
              .filter(({ id, active }) => active || id === roomTypeId)
              .map(({ id, name, maxCapacity }) => (
                <option key={id} value={id}>
                  {name} (hasta {maxCapacity})
                </option>
              ))}
          </select>
        </Field>
        <Field label="Huéspedes">
          <input name="guests" type="number" required min={1} max={99} defaultValue={guests} />
        </Field>
      </div>
      {roomId !== null && (
        <label className="check">
          <input type="checkbox" name="anyRoom" />
          Vale cualquier habitación del tipo, no solo la {catalog.rooms.get(roomId)?.number}. Habrá que asignarla
          después.
        </label>
      )}
    </Sheet>
  );
}

function readAmount(form: FormData): string {
  const amount = parseUsd(textOf(form, 'amount'));
  if (amount === null) throw new ApiError('Escribe un importe mayor que cero, por ejemplo 45.50.');
  return amount;
}

function readPayment(form: FormData) {
  const reference = textOf(form, 'reference');
  return { method: form.get('method'), ...(reference !== '' && { reference }) };
}

function PaymentFields({ amount }: { amount: string }) {
  return (
    <>
      <Field label="Importe en USD">
        <input name="amount" required inputMode="decimal" defaultValue={amount} autoComplete="off" />
      </Field>
      <Field label="Medio">
        <select name="method">
          <option value="efectivo">Efectivo</option>
          <option value="tarjeta">Tarjeta</option>
          <option value="transferencia">Transferencia</option>
          <option value="otro">Otro</option>
        </select>
      </Field>
      <Field label="Referencia" hint="opcional">
        <input name="reference" maxLength={100} autoComplete="off" />
      </Field>
    </>
  );
}

type Guest = Reservation['guest'];

export function readGuest(form: FormData): Guest {
  const fullName = textOf(form, 'fullName');
  const identityDocument = textOf(form, 'identityDocument');
  if (fullName === '' || identityDocument === '') {
    throw new ApiError('El nombre y el documento del huésped son obligatorios.');
  }
  return {
    fullName,
    identityDocument,
    phone: textOf(form, 'phone') || null,
    email: textOf(form, 'email') || null,
    notes: textOf(form, 'notes') || null,
  };
}

// The browser must not offer the data of a guest to the next one.
export function GuestFields({ guest }: { guest?: Guest }) {
  return (
    <>
      <Field label="Nombre completo">
        <input name="fullName" required maxLength={200} defaultValue={guest?.fullName} autoComplete="off" />
      </Field>
      <Field label="Cédula o pasaporte">
        <input
          name="identityDocument"
          required
          maxLength={50}
          defaultValue={guest?.identityDocument}
          autoComplete="off"
        />
      </Field>
      <Field label="Teléfono" hint="opcional">
        <input name="phone" type="tel" maxLength={32} defaultValue={guest?.phone ?? ''} autoComplete="off" />
      </Field>
      <Field label="Correo" hint="opcional">
        <input name="email" type="email" maxLength={254} defaultValue={guest?.email ?? ''} autoComplete="off" />
      </Field>
      <Field label="Notas" hint="opcional">
        <textarea name="notes" rows={2} maxLength={2000} defaultValue={guest?.notes ?? ''} autoComplete="off" />
      </Field>
    </>
  );
}
