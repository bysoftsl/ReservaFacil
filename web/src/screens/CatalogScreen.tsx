import { useState } from 'react';
import { loadCatalog, request } from '../api.ts';
import type { Room, RoomType } from '../api.ts';
import { plural } from '../format.ts';
import { ActiveButton, changedFields, Field, Header, Loaded, Sheet, textOf, toast, useLoad } from '../ui.tsx';

type Editing = { type: RoomType | null } | { room: Room | null };

/** RF-007 to RF-012. Nothing is deleted: what is no longer used is deactivated. */
export function CatalogScreen() {
  const state = useLoad('catalog', async () => {
    const catalog = await loadCatalog();
    return {
      types: [...catalog.types.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')),
      rooms: [...catalog.rooms.values()].sort((a, b) => a.number.localeCompare(b.number, 'es', { numeric: true })),
    };
  });
  const [editing, setEditing] = useState<Editing | null>(null);
  const close = () => {
    setEditing(null);
    state.reload();
  };
  const finish = (message: string) => {
    toast(message);
    close();
  };
  return (
    <>
      <Header title="Tipos y habitaciones" back="#/mas" />
      <Loaded state={state}>
        {({ types, rooms }) => (
          <>
            <div className="acts">
              {types.some(({ active }) => active) && (
                <button className="b p" onClick={() => setEditing({ room: null })}>
                  Añadir habitación
                </button>
              )}
              <button className="b" onClick={() => setEditing({ type: null })}>
                Añadir tipo
              </button>
            </div>
            {types.length === 0 && <p className="note">Empieza por añadir un tipo de habitación.</p>}
            {types.map((type) => {
              const own = rooms.filter(({ roomTypeId }) => roomTypeId === type.id);
              return (
                <section key={type.id} aria-label={type.name}>
                  <div className="heading">
                    <h2>
                      {type.name} {!type.active && <span className="tag">Desactivado</span>}
                    </h2>
                    <button className="b s" onClick={() => setEditing({ type })}>
                      Editar tipo
                    </button>
                  </div>
                  <p className="muted">
                    Hasta {plural(type.maxCapacity, 'huésped', 'huéspedes')} ·{' '}
                    {plural(own.filter(({ active }) => active).length, 'habitación activa', 'habitaciones activas')}
                  </p>
                  {own.map((room) => (
                    <button className="row" key={room.id} onClick={() => setEditing({ room })}>
                      <span className="num">{room.number}</span>
                      <span>
                        <small>
                          {room.location} · {plural(room.capacity, 'huésped', 'huéspedes')}
                        </small>
                      </span>
                      {!room.active && <span className="tag">Desactivada</span>}
                      <span>Editar</span>
                    </button>
                  ))}
                </section>
              );
            })}
            {editing !== null &&
              ('type' in editing ? (
                <TypeSheet type={editing.type} onClose={close} onDone={finish} />
              ) : (
                <RoomSheet room={editing.room} types={types} onClose={close} onDone={finish} />
              ))}
          </>
        )}
      </Loaded>
    </>
  );
}

interface SheetProps {
  onClose: () => void;
  onDone: (message: string) => void;
}

function TypeSheet({ type, onClose, onDone }: SheetProps & { type: RoomType | null }) {
  const [leaving, setLeaving] = useState(false);
  if (type !== null && leaving) {
    return (
      <Sheet
        title={`¿Desactivar ${type.name}?`}
        submit="Desactivar"
        danger
        onClose={() => setLeaving(false)}
        onSubmit={async () => {
          await request('POST', `/tipos-habitacion/${type.id}/desactivar`);
          onDone('Tipo desactivado');
        }}
      >
        <p>Dejará de ofrecerse. Antes hay que desactivar sus habitaciones o cambiarlas de tipo.</p>
      </Sheet>
    );
  }
  return (
    <Sheet
      key="edit"
      title={type === null ? 'Añadir tipo' : `Editar ${type.name}`}
      submit="Guardar"
      onClose={onClose}
      onSubmit={async (form) => {
        const next = {
          name: textOf(form, 'name'),
          maxCapacity: Number(textOf(form, 'maxCapacity')),
          description: textOf(form, 'description') || null,
        };
        if (type === null) await request('POST', '/tipos-habitacion', next);
        else await request('PATCH', `/tipos-habitacion/${type.id}`, changedFields(type, next));
        onDone(type === null ? 'Tipo añadido. Ponle tarifas para poder reservarlo' : 'Tipo cambiado');
      }}
    >
      <Field label="Nombre">
        <input name="name" required maxLength={100} pattern=".*\S.*" autoComplete="off" defaultValue={type?.name} />
      </Field>
      <Field label="Máximo de huéspedes">
        <input name="maxCapacity" type="number" required min={1} max={65535} defaultValue={type?.maxCapacity} />
      </Field>
      <Field label="Descripción" hint="opcional">
        <textarea name="description" rows={2} maxLength={2000} defaultValue={type?.description ?? ''} />
      </Field>
      {type !== null && (
        <ActiveButton
          active={type.active}
          onDeactivate={() => setLeaving(true)}
          onActivate={async () => {
            await request('PATCH', `/tipos-habitacion/${type.id}`, { active: true });
            onDone('Tipo activado');
          }}
        />
      )}
    </Sheet>
  );
}

function RoomSheet({ room, types, onClose, onDone }: SheetProps & { room: Room | null; types: RoomType[] }) {
  const [leaving, setLeaving] = useState(false);
  if (room !== null && leaving) {
    return (
      <Sheet
        title={`¿Desactivar la habitación ${room.number}?`}
        submit="Desactivar"
        danger
        onClose={() => setLeaving(false)}
        onSubmit={async () => {
          await request('POST', `/habitaciones/${room.id}/desactivar`);
          onDone(`Habitación ${room.number} desactivada`);
        }}
      >
        <p>Dejará de verse y de ofrecerse. Se conservan sus reservas anteriores y puedes volver a activarla.</p>
      </Sheet>
    );
  }
  return (
    <Sheet
      key="edit"
      title={room === null ? 'Añadir habitación' : `Editar habitación ${room.number}`}
      submit="Guardar"
      onClose={onClose}
      onSubmit={async (form) => {
        const next = {
          number: textOf(form, 'number'),
          roomTypeId: textOf(form, 'roomTypeId'),
          capacity: Number(textOf(form, 'capacity')),
          location: textOf(form, 'location'),
          description: textOf(form, 'description') || null,
        };
        if (room === null) {
          await request('POST', '/habitaciones', { ...next, operationalState: textOf(form, 'operationalState') });
        } else await request('PATCH', `/habitaciones/${room.id}`, changedFields(room, next));
        onDone(`Habitación ${next.number} ${room === null ? 'añadida' : 'cambiada'}`);
      }}
    >
      <div className="pair">
        <Field label="Número">
          <input
            name="number"
            required
            maxLength={32}
            pattern=".*\S.*"
            autoComplete="off"
            defaultValue={room?.number}
          />
        </Field>
        <Field label="Huéspedes">
          <input name="capacity" type="number" required min={1} max={65535} defaultValue={room?.capacity} />
        </Field>
      </div>
      <Field label="Tipo">
        <select name="roomTypeId" defaultValue={room?.roomTypeId}>
          {types
            .filter(({ id, active }) => active || id === room?.roomTypeId)
            .map(({ id, name, maxCapacity }) => (
              <option key={id} value={id}>
                {name} (hasta {maxCapacity})
              </option>
            ))}
        </select>
      </Field>
      <Field label="Piso o ubicación">
        <input
          name="location"
          required
          maxLength={100}
          pattern=".*\S.*"
          autoComplete="off"
          defaultValue={room?.location}
        />
      </Field>
      {room === null && (
        <Field label="Estado">
          <select name="operationalState">
            <option value="pendiente_de_limpieza">Por limpiar</option>
            <option value="en_limpieza">En limpieza</option>
            <option value="lista_para_ocupar">Lista</option>
          </select>
        </Field>
      )}
      <Field label="Descripción" hint="opcional">
        <textarea name="description" rows={2} maxLength={2000} defaultValue={room?.description ?? ''} />
      </Field>
      {room !== null && (
        <ActiveButton
          active={room.active}
          onDeactivate={() => setLeaving(true)}
          onActivate={async () => {
            await request('PATCH', `/habitaciones/${room.id}`, { active: true });
            onDone(`Habitación ${room.number} activada`);
          }}
        />
      )}
    </Sheet>
  );
}
