import { useState } from 'react';
import { ApiError, listAll, loadCatalog, request } from '../api.ts';
import type { Block, Catalog, Reservation, Role, Room } from '../api.ts';
import { hotelNow, plural, showDate } from '../format.ts';
import { Field, Header, Loaded, Panel, Sheet, textOf, toast, useAction, useLoad, useRefreshOnReturn } from '../ui.tsx';

type State = Room['operationalState'];

const states: [State, string][] = [
  ['lista_para_ocupar', 'Lista'],
  ['ocupada', 'Ocupada'],
  ['pendiente_de_limpieza', 'Por limpiar'],
  ['en_limpieza', 'En limpieza'],
  ['fuera_de_servicio_o_mantenimiento', 'Fuera de servicio'],
];
const stateNames = Object.fromEntries(states) as Record<State, string>;

/** RF-014-bis: what can be done by hand in each state. */
const steps: Record<State, [State, string][]> = {
  lista_para_ocupar: [['pendiente_de_limpieza', 'Pedir limpieza']],
  ocupada: [],
  pendiente_de_limpieza: [['en_limpieza', 'Empezar limpieza']],
  en_limpieza: [
    ['lista_para_ocupar', 'Marcar como lista'],
    ['pendiente_de_limpieza', 'Interrumpir limpieza'],
  ],
  fuera_de_servicio_o_mantenimiento: [['pendiente_de_limpieza', 'Volver a poner en servicio']],
};

// Kept to show the same list on coming back.
let remembered: State | 'todas' = 'todas';

async function loadRooms() {
  const [catalog, blocks] = await Promise.all([loadCatalog(), listAll<Block>('/bloqueos', { status: 'vigente' })]);
  return { catalog, blocks: blocks.items };
}

/** The open room is in the address, so that the back button of a phone closes it and other screens can link to it. */
export function RoomsScreen({ id, role }: { id: string; role: Role }) {
  const state = useLoad('rooms', loadRooms);
  const [filter, setFilter] = useState(remembered);
  useRefreshOnReturn(state.reload);
  const close = () => {
    location.replace('#/habitaciones');
    // An action may have been rejected because the room changed from another device.
    state.reload();
  };
  const finish = (message: string) => {
    close();
    toast(message);
  };
  const choose = (next: typeof remembered) => {
    remembered = next;
    setFilter(next);
  };
  return (
    <>
      <Header title="Habitaciones">
        <p className="muted">Toca una para cambiar su estado.</p>
      </Header>
      <Loaded state={state}>
        {({ catalog, blocks }) => {
          const rooms = [...catalog.rooms.values()]
            .filter(({ active }) => active)
            .sort((a, b) => a.number.localeCompare(b.number, 'es', { numeric: true }));
          const shown = rooms.filter(({ operationalState }) => filter === 'todas' || operationalState === filter);
          const places = [...new Set(shown.map(({ location }) => location))].sort((a, b) =>
            a.localeCompare(b, 'es', { numeric: true }),
          );
          const open = rooms.find((room) => room.id === id);
          return (
            <>
              <div className="chips">
                <button aria-pressed={filter === 'todas'} onClick={() => choose('todas')}>
                  Todas {rooms.length}
                </button>
                {states.map(([state, name]) => (
                  <button key={state} aria-pressed={filter === state} onClick={() => choose(state)}>
                    {name} {rooms.filter(({ operationalState }) => operationalState === state).length}
                  </button>
                ))}
              </div>
              {places.map((place) => (
                <section key={place}>
                  <h2>{place}</h2>
                  <div className="grid">
                    {shown
                      .filter(({ location }) => location === place)
                      .map((room) => (
                        <a key={room.id} className={`room ${room.operationalState}`} href={`#/habitaciones/${room.id}`}>
                          <b>{room.number}</b>
                          <small>
                            {stateNames[room.operationalState]}
                            <BlockMark blocks={blocks.filter(({ roomId }) => roomId === room.id)} />
                          </small>
                        </a>
                      ))}
                  </div>
                </section>
              ))}
              {shown.length === 0 && <p className="note">No hay habitaciones en ese estado.</p>}
              {open !== undefined && (
                <RoomPanel
                  // The actions depend on the state, which may have been changed from another device.
                  key={`${open.id}-${open.operationalState}`}
                  room={open}
                  catalog={catalog}
                  blocks={blocks.filter(({ roomId }) => roomId === open.id)}
                  role={role}
                  onClose={close}
                  onDone={finish}
                />
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function BlockMark({ blocks }: { blocks: Block[] }) {
  if (blocks.length === 0) return null;
  const first = blocks.map(({ startsOn }) => startsOn).sort()[0];
  return (
    <>
      <br />
      {first <= hotelNow().date ? 'Bloqueada' : `Bloqueo el ${showDate(first, { weekday: undefined })}`}
    </>
  );
}

function RoomPanel({
  room,
  catalog,
  blocks,
  role,
  onClose,
  onDone,
}: {
  room: Room;
  catalog: Catalog;
  blocks: Block[];
  role: Role;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { busy, error, run } = useAction();
  const [editing, setEditing] = useState<Block | 'new' | null>(null);
  const { id, number, operationalState: state } = room;
  const isAdmin = role === 'administrador';
  const outOfService = state === 'fuera_de_servicio_o_mantenimiento';

  if (editing !== null) {
    return (
      <BlockSheet
        room={room}
        block={editing === 'new' ? null : editing}
        onClose={() => setEditing(null)}
        onDone={onDone}
      />
    );
  }
  const actions: [State, string][] = [
    // PA-003: only an administrator puts a room out of service or brings it back.
    ...(outOfService && !isAdmin ? [] : steps[state]),
    ...(isAdmin && !outOfService && state !== 'ocupada'
      ? ([['fuera_de_servicio_o_mantenimiento', 'Poner fuera de servicio']] as [State, string][])
      : []),
  ];
  const change = (next: State) =>
    run(async () => {
      await request('PATCH', `/habitaciones/${id}/estado-operativo`, { operationalState: next });
      onDone(`Habitación ${number}: ${stateNames[next].toLowerCase()}`);
    });
  const release = (block: Block) =>
    run(async () => {
      await request('DELETE', `/bloqueos/${block.id}`);
      onDone(
        blocks.length > 1
          ? `Bloqueo liberado. La habitación ${number} tiene otros.`
          : `Habitación ${number} desbloqueada`,
      );
    });
  return (
    <Panel title={`Habitación ${number}`} busy={busy} onClose={onClose}>
      <p>
        <span className={`tag ${state}`}>{stateNames[state]}</span> {catalog.types.get(room.roomTypeId)?.name}, hasta{' '}
        {plural(room.capacity, 'huésped', 'huéspedes')}.
      </p>
      {room.description && <p className="muted">{room.description}</p>}
      {state === 'ocupada' && <Occupant roomId={id} />}
      {outOfService && (
        <p className="note">
          No admite entradas, pero se sigue ofreciendo para reservas salvo que se bloqueen sus fechas.
          {!isAdmin && ' Solo el administrador puede ponerla en servicio.'}
        </p>
      )}
      {blocks.map((block) => (
        <div className="row wrap" key={block.id}>
          <span>
            <b>Bloqueada</b>
            <small>
              Desde {showDate(block.startsOn)},{' '}
              {block.endsOn === null ? 'sin fecha de fin' : `libre otra vez el ${showDate(block.endsOn)}`}
            </small>
          </span>
          {isAdmin && (
            <span className="buttons">
              <button className="b s" disabled={busy} onClick={() => setEditing(block)}>
                Cambiar
              </button>
              <button className="b s" disabled={busy} onClick={() => void release(block)}>
                Desbloquear
              </button>
            </span>
          )}
        </div>
      ))}
      {error !== '' && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="acts column">
        {actions.map(([next, label], index) => (
          <button key={next} className={index === 0 ? 'b p' : 'b'} disabled={busy} onClick={() => void change(next)}>
            {label}
          </button>
        ))}
        {isAdmin && (
          <button className="b" disabled={busy} onClick={() => setEditing('new')}>
            Bloquear fechas
          </button>
        )}
        <button className="b" disabled={busy} onClick={onClose}>
          Volver
        </button>
      </div>
    </Panel>
  );
}

function Occupant({ roomId }: { roomId: string }) {
  const state = useLoad(roomId, async () => {
    const { items } = await listAll<Reservation>('/reservas', { status: 'en_estancia' });
    return { stay: items.find((reservation) => reservation.roomId === roomId) };
  });
  return (
    <Loaded state={state}>
      {({ stay }) =>
        stay !== undefined && (
          <p className="note">
            {stay.guest.fullName}, hasta el {showDate(stay.departure)}. Se libera al registrar la salida.{' '}
            <a href={`#/reservas/${stay.id}`}>Ver reserva</a>
          </p>
        )
      }
    </Loaded>
  );
}

function BlockSheet({
  room,
  block,
  onClose,
  onDone,
}: {
  room: Room;
  block: Block | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { date } = hotelNow();
  return (
    <Sheet
      title={`${block === null ? 'Bloquear' : 'Cambiar bloqueo de'} habitación ${room.number}`}
      submit={block === null ? 'Bloquear' : 'Guardar'}
      onClose={onClose}
      onSubmit={async (form) => {
        const startsOn = textOf(form, 'startsOn');
        const endsOn = textOf(form, 'endsOn') || null;
        if (endsOn !== null && endsOn <= startsOn) {
          throw new ApiError('La habitación debe quedar libre después del primer día bloqueado.');
        }
        if (block === null) await request('POST', `/habitaciones/${room.id}/bloqueos`, { startsOn, endsOn });
        else {
          const changes = {
            ...(startsOn !== block.startsOn && { startsOn }),
            ...(endsOn !== block.endsOn && { endsOn }),
          };
          if (Object.keys(changes).length === 0) throw new ApiError('No has cambiado ningún dato.');
          await request('PATCH', `/bloqueos/${block.id}`, changes);
        }
        onDone(block === null ? `Habitación ${room.number} bloqueada` : 'Bloqueo cambiado');
      }}
    >
      <p>No se ofrecerá para reservas esas noches. Su estado de limpieza no cambia.</p>
      <div className="pair">
        <Field label="Desde">
          <input
            name="startsOn"
            type="date"
            required
            min={block !== null && block.startsOn < date ? block.startsOn : date}
            defaultValue={block?.startsOn ?? date}
          />
        </Field>
        <Field label="Libre otra vez el">
          <input name="endsOn" type="date" min={date} defaultValue={block?.endsOn ?? ''} />
        </Field>
      </div>
      <p className="muted">Sin la segunda fecha, queda bloqueada hasta que la desbloquees.</p>
    </Sheet>
  );
}
