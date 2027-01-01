import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HotelCalendarAdapter } from '../../dist/infrastructure/adapters/time/hotel-calendar.adapter.js';
import { startTestApi } from './support/test-api.mjs';

test('listings for the staff interface (task 18)', { timeout: 60000 }, async (t) => {
  let clock = { date: '2090-05-01', time: '10:00' };
  t.mock.method(HotelCalendarAdapter.prototype, 'now', () => clock);
  const { request, admin, reception } = await startTestApi(t, 'listings');
  const created = async (path, body, token = admin) => {
    const response = await request('POST', path, token, body);
    assert.equal(response.status, 201, `${path}: ${JSON.stringify(response.body)}`);
    return response.body;
  };
  const ids = ({ status, body }) => {
    assert.equal(status, 200, JSON.stringify(body));
    return body.items.map(({ id }) => id);
  };
  /** Every id, one page at a time. */
  const pages = async (fetchPage) => {
    const found = [];
    let cursor;
    do {
      const response = await fetchPage(cursor);
      assert.ok(response.body.items.length <= 1);
      found.push(...ids(response));
      cursor = response.body.nextCursor;
    } while (cursor !== null);
    return found;
  };

  const type = await created('/tipos-habitacion', { name: 'Doble', maxCapacity: 2 });
  const rooms = [];
  for (const number of ['101', '102', '103']) {
    rooms.push(
      await created('/habitaciones', {
        number,
        roomTypeId: type.id,
        capacity: 2,
        location: 'Planta 1',
        operationalState: 'lista_para_ocupar',
      }),
    );
  }
  await created('/tarifas/rango', {
    roomTypeId: type.id,
    startsOn: '2090-05-01',
    endsOn: '2090-06-30',
    amountUsd: '80',
  });

  await t.test('CA-098: an administrator lists the accounts without their passwords', async () => {
    const extra = await created('/usuarios', {
      username: 'noche',
      password: 'una-clave-larga',
      role: 'recepcionista',
    });
    assert.equal((await request('POST', `/usuarios/${extra.id}/desactivar`, admin)).status, 204);

    const { body } = await request('GET', '/usuarios', admin);
    assert.deepEqual(
      body.items.map(({ username, role, active }) => [username, role, active]),
      [
        ['administrador', 'administrador', true],
        ['recepcionista', 'recepcionista', true],
        ['noche', 'recepcionista', false],
      ],
    );
    for (const item of body.items) assert.deepEqual(Object.keys(item).sort(), ['active', 'id', 'role', 'username']);
    const paged = await pages((cursor) =>
      request('GET', `/usuarios?limit=1${cursor ? `&cursor=${cursor}` : ''}`, admin),
    );
    assert.deepEqual(
      paged,
      body.items.map(({ id }) => id),
    );
    assert.equal((await request('GET', '/usuarios', reception)).status, 403);
    assert.equal((await request('GET', '/usuarios')).status, 401);
  });

  await t.test('CA-099: both roles list the blocks of a room and tell which are in force', async () => {
    const block = async (room, startsOn, endsOn) =>
      (await created(`/habitaciones/${room.id}/bloqueos`, { startsOn, ...(endsOn && { endsOn }) })).id;
    const finished = await block(rooms[2], '2090-05-01', '2090-05-02');
    const current = await block(rooms[2], '2090-05-01', '2090-05-03');
    const future = await block(rooms[2], '2090-06-20', '2090-06-21');
    const released = await block(rooms[2], '2090-06-22');
    const other = await block(rooms[1], '2090-06-25');
    assert.equal((await request('DELETE', `/bloqueos/${released}`, admin)).status, 204);
    clock = { date: '2090-05-02', time: '10:00' };

    const list = async (query, token = reception) => ids(await request('GET', `/bloqueos${query}`, token));
    const room = `roomId=${rooms[2].id}`;
    assert.deepEqual(await list('', admin), [finished, current, future, released, other]);
    assert.deepEqual(await list(`?${room}`), [finished, current, future, released]);
    // The end is excluded: the block that ends today has finished.
    assert.deepEqual(await list(`?${room}&status=vigente`), [current, future]);
    assert.deepEqual(await list(`?${room}&status=cerrado`), [finished, released]);
    assert.deepEqual(await list('?status=vigente'), [current, future, other]);
    assert.deepEqual(await list('?roomId=999999'), []);
    assert.deepEqual(
      await pages((cursor) =>
        request('GET', `/bloqueos?status=vigente&limit=1${cursor ? `&cursor=${cursor}` : ''}`, reception),
      ),
      [current, future, other],
    );
    const { nextCursor } = (await request('GET', '/bloqueos?status=vigente&limit=1', reception)).body;
    assert.equal((await request('GET', `/bloqueos?status=cerrado&cursor=${nextCursor}`, reception)).status, 400);
    assert.equal((await request('GET', '/bloqueos?status=liberado', reception)).status, 400);
    assert.equal((await request('GET', '/bloqueos')).status, 401);
    clock = { date: '2090-05-01', time: '10:00' };
    assert.equal((await request('DELETE', `/bloqueos/${current}`, admin)).status, 204);
    assert.equal((await request('DELETE', `/bloqueos/${finished}`, admin)).status, 204);
  });

  const reserve = async (fullName, identityDocument, arrival, departure, option = { roomTypeId: type.id }) => {
    const body = await created(
      '/reservas',
      { ...option, arrival, departure, guests: 1, guest: { fullName, identityDocument } },
      reception,
    );
    assert.equal(body.resultado, 'reserva_confirmada');
    return body.id;
  };
  const lucia = await reserve('Lucía Andrade Peña', '0912345678', '2090-05-01', '2090-05-03', { roomId: rooms[0].id });
  const thomas = await reserve('Thomas Keller', 'C01X_47', '2090-05-01', '2090-05-05', { roomId: rooms[1].id });
  const luciano = await reserve('Luciano Mora', '0998765432', '2090-05-10', '2090-05-12');
  const cancelled = await reserve('Lucia Ríos 100%', '0955555555', '2090-05-20', '2090-05-22');
  assert.equal((await request('POST', `/reservas/${cancelled}/cancelar`, admin, {})).status, 200);

  await t.test('CA-100: filters reservations by dates, with the limits included', async () => {
    const list = async (query) => ids(await request('GET', `/reservas?${query}`, reception));
    assert.deepEqual(await list('arrivalFrom=2090-05-01&arrivalTo=2090-05-01'), [lucia, thomas]);
    assert.deepEqual(await list('departureFrom=2090-05-05&departureTo=2090-05-12'), [thomas, luciano]);
    assert.deepEqual(await list('arrivalFrom=2090-05-02'), [luciano, cancelled]);
    assert.deepEqual(await list('arrivalFrom=2090-05-02&status=confirmada'), [luciano]);
    // The reservations that occupy any night from the 4th to the 10th.
    assert.deepEqual(await list('arrivalTo=2090-05-10&departureFrom=2090-05-05'), [thomas, luciano]);
    assert.deepEqual(await list('arrivalFrom=2090-05-12&arrivalTo=2090-05-02'), []);
    assert.equal((await request('GET', '/reservas?arrivalFrom=2090-02-30', reception)).status, 400);
    assert.equal((await request('GET', '/reservas?arrivalFrom=', reception)).status, 400);
    assert.equal((await request('GET', '/reservas?text=Lucia', reception)).status, 400);
    const { nextCursor } = (await request('GET', '/reservas?arrivalTo=2090-05-02&limit=1', reception)).body;
    assert.equal(
      (await request('GET', `/reservas?departureTo=2090-05-02&cursor=${nextCursor}`, reception)).status,
      400,
    );
  });

  await t.test('CA-101: searches by guest, identity document or room', async () => {
    const search = async (text, rest = {}) =>
      ids(await request('POST', '/reservas/busquedas', reception, { text, ...rest }));
    assert.deepEqual(await search('lucia'), [lucia, luciano, cancelled]);
    assert.deepEqual(await search('  ANDRADE   lucia '), [lucia]);
    assert.deepEqual(await search('pena'), [lucia]);
    assert.deepEqual(await search('Lucía Mora'), [luciano]);
    assert.deepEqual(await search('Thomas Mora'), []);
    assert.deepEqual(await search('345678'), [lucia]);
    assert.deepEqual(await search('102'), [thomas]);
    assert.deepEqual(await search('keller 102'), [thomas]);
    // The number of a room is not searched by parts.
    assert.deepEqual(await search('10'), [cancelled]);
    assert.deepEqual(await search('lucia', { status: 'confirmada', arrivalFrom: '2090-05-02' }), [luciano]);
    assert.deepEqual(await search('nadie'), []);
  });

  await t.test('takes the wildcards and the quotes of a search as plain text', async () => {
    const search = async (text) => ids(await request('POST', '/reservas/busquedas', reception, { text }));
    assert.deepEqual(await search('%'), [cancelled]);
    assert.deepEqual(await search('_'), [thomas]);
    for (const text of ['!', '\\', "' OR '1'='1", 'Luc%a']) assert.deepEqual(await search(text), [], text);
  });

  await t.test('pages a search without showing its text in the cursor', async () => {
    const text = 'lucia '.repeat(16).trim();
    const search = (cursor, rest = {}) =>
      request('POST', '/reservas/busquedas', reception, {
        text,
        limit: 1,
        arrivalFrom: '2090-05-01',
        arrivalTo: '2090-05-30',
        departureFrom: '2090-05-01',
        departureTo: '2090-05-30',
        ...(cursor && { cursor }),
        ...rest,
      });
    assert.deepEqual(await pages((cursor) => search(cursor)), [lucia, luciano, cancelled]);
    const { nextCursor } = (await search()).body;
    assert.doesNotMatch(Buffer.from(nextCursor, 'base64url').toString(), /lucia/i);
    assert.equal((await search(nextCursor, { text: 'otro' })).status, 400);
    // The longest cursor that a search can produce still fits in the limit of 256 characters.
    const longest = JSON.stringify({
      collection: `reservations:no_se_presento${':2090-05-01'.repeat(4)}:${'x'.repeat(43)}`,
      after: '1'.repeat(20),
    });
    assert.ok(Buffer.from(longest).toString('base64url').length <= 256);
  });

  await t.test('rejects invalid or anonymous searches', async () => {
    for (const body of [
      {},
      { text: '' },
      { text: '  ' },
      { text: 'a'.repeat(101) },
      { text: 1 },
      { text: 'a', x: 1 },
    ]) {
      assert.equal((await request('POST', '/reservas/busquedas', reception, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await request('POST', '/reservas/busquedas', undefined, { text: 'lucia' })).status, 401);
  });
});
