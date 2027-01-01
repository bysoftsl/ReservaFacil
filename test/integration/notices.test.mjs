import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NoticesService } from '../../dist/application/use-cases/notices.service.js';
import { HotelCalendarAdapter } from '../../dist/infrastructure/adapters/time/hotel-calendar.adapter.js';
import { Notice } from '../../dist/infrastructure/persistence/typeorm/entities/notice.entity.js';
import { ReservationPriceLine } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price-line.entity.js';
import { ReservationPrice } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price.entity.js';
import { Reservation } from '../../dist/infrastructure/persistence/typeorm/entities/reservation.entity.js';
import { RoomRate } from '../../dist/infrastructure/persistence/typeorm/entities/room-rate.entity.js';
import { Room } from '../../dist/infrastructure/persistence/typeorm/entities/room.entity.js';
import { WaitlistRequest } from '../../dist/infrastructure/persistence/typeorm/entities/waitlist-request.entity.js';
import { startTestApi } from './support/test-api.mjs';

test('waiting list and notices (task 12)', { timeout: 60000 }, async (t) => {
  // The hotel clock is replaced, and the job that runs every minute is called by hand.
  let clock = { date: '2090-05-01', time: '10:00' };
  t.mock.method(HotelCalendarAdapter.prototype, 'now', () => clock);
  const at = (day, time) => {
    clock = { date: `2090-05-${day}`, time };
  };

  const { app, source, request, admin, reception } = await startTestApi(t, 'notices');
  const refresh = () => app.get(NoticesService).refresh();
  const notices = source.getRepository(Notice);
  const reservations = source.getRepository(Reservation);
  const waitlist = source.getRepository(WaitlistRequest);
  const rooms = source.getRepository(Room);

  const created = async (path, body) => {
    const response = await request('POST', path, admin, body);
    assert.equal(response.status, 201, `${path}: ${JSON.stringify(response.body)}`);
    return response.body;
  };
  const type = await created('/tipos-habitacion', { name: 'Doble', maxCapacity: 2 });
  const room = await created('/habitaciones', {
    number: '101',
    roomTypeId: type.id,
    capacity: 2,
    location: 'Planta 1',
    operationalState: 'lista_para_ocupar',
  });
  await created('/tarifas/rango', {
    roomTypeId: type.id,
    startsOn: '2090-05-01',
    endsOn: '2090-05-31',
    amountUsd: '100',
  });

  const book = (name = 'Ana Vera', arrival = '10', departure = '12', option = { roomId: room.id }) =>
    created('/reservas', {
      ...option,
      arrival: `2090-05-${arrival}`,
      departure: `2090-05-${departure}`,
      guests: 2,
      guest: { fullName: name, identityDocument: '0912345678' },
    });
  const post = (path, token = reception, body = undefined) => request('POST', path, token, body);
  const confirm = (id, token) => post(`/solicitudes-en-espera/${id}/confirmar`, token);
  const withdraw = (id, token) => post(`/solicitudes-en-espera/${id}/retirar`, token);
  const cancel = async (id) => assert.equal((await post(`/reservas/${id}/cancelar`, admin, {})).status, 200);
  const readRequest = async (id) => (await request('GET', `/solicitudes-en-espera/${id}`, reception)).body;
  const list = async (query = '', token = reception) => {
    const response = await request('GET', `/avisos${query}`, token);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.items;
  };
  const scenario = (name, run) =>
    t.test(name, async () => {
      at('01', '10:00');
      for (const repository of [
        notices,
        waitlist,
        ...[ReservationPriceLine, ReservationPrice].map((entity) => source.getRepository(entity)),
        reservations,
      ]) {
        await repository.createQueryBuilder().delete().execute();
      }
      await rooms.update(room.id, { operationalState: 'lista_para_ocupar' });
      await run();
    });
  /** A reservation that takes the room, and somebody waiting for the same nights. */
  const fullRoom = async () => {
    const reservation = await book();
    const waiting = await book('Beatriz Paz');
    assert.equal(waiting.resultado, 'solicitud_en_espera');
    return { reservation, waiting };
  };

  await scenario('CA-037, CA-038: tells about recovered availability once, to both roles', async () => {
    const { reservation, waiting } = await fullRoom();
    await refresh();
    assert.deepEqual(await list(), []);

    await cancel(reservation.id);
    await refresh();
    await refresh();
    const items = await list();
    assert.equal(items.length, 1);
    const [{ id, createdAt, ...notice }] = items;
    assert.match(id, /^\d+$/);
    assert.ok(Math.abs(Date.now() - Date.parse(createdAt)) < 30000);
    assert.deepEqual(notice, {
      type: 'disponibilidad',
      status: 'vigente',
      closedAt: null,
      waitlistRequestId: waiting.id,
      reservationId: null,
      stay: { roomTypeId: type.id, roomId: room.id, arrival: '2090-05-10', departure: '2090-05-12', guests: 2 },
    });
    assert.deepEqual(await list('', admin), items);
    assert.equal((await readRequest(waiting.id)).status, 'en_espera');
  });

  await scenario('a notice closes with the availability and a new one opens when it comes back', async () => {
    const { reservation, waiting } = await fullRoom();
    await cancel(reservation.id);
    await refresh();
    const other = await book('Carla Ríos');
    await refresh();
    const [closed] = await list('?status=cerrado');
    assert.equal(closed.waitlistRequestId, waiting.id);
    assert.ok(closed.closedAt >= closed.createdAt);
    assert.deepEqual(await list('?status=vigente'), []);
    await cancel(other.id);
    await refresh();
    const [open] = await list('?status=vigente&type=disponibilidad');
    assert.notEqual(open.id, closed.id);
    assert.equal((await list()).length, 2);
  });

  await scenario('simultaneous runs, as with several instances, do not duplicate notices', async () => {
    const { reservation } = await fullRoom();
    await book('Carla Ríos', '10', '12', { roomTypeId: type.id });
    await cancel(reservation.id);
    await Promise.all(Array.from({ length: 6 }, refresh));
    assert.equal((await list()).length, 2); // One for each person waiting for the same room (PA-005).
  });

  await scenario('CA-039: confirms the requested option and closes the notice', async () => {
    const { reservation, waiting } = await fullRoom();
    await cancel(reservation.id);
    await refresh();
    const response = await confirm(waiting.id);
    assert.equal(response.status, 201);
    const confirmed = response.body;
    assert.equal(response.headers.get('location'), `/api/v1/reservas/${confirmed.id}`);
    assert.deepEqual(confirmed, {
      id: confirmed.id,
      arrival: '2090-05-10',
      departure: '2090-05-12',
      guests: 2,
      roomTypeId: type.id,
      roomId: room.id,
      guest: waiting.guest,
      status: 'confirmada',
      baseAmountUsd: '200.00',
      totalUsd: '200.00',
      cancellationReason: null,
      checkedInAt: null,
      checkedOutAt: null,
      currency: 'USD',
    });
    assert.deepEqual((await request('GET', `/reservas/${confirmed.id}`, reception)).body, confirmed);
    const { resultado, ...original } = waiting;
    assert.equal(resultado, 'solicitud_en_espera');
    assert.deepEqual(await readRequest(waiting.id), {
      ...original,
      status: 'confirmada',
      confirmedReservationId: confirmed.id,
    });
    await refresh();
    assert.deepEqual(await list('?status=vigente'), []);
    assert.equal((await confirm(waiting.id)).status, 409);
    assert.equal((await withdraw(waiting.id)).status, 409);
  });

  await scenario('CA-040: does not confirm when the availability is gone', async () => {
    const { reservation, waiting } = await fullRoom();
    await cancel(reservation.id);
    await refresh();
    await book('Carla Ríos');
    const before = await readRequest(waiting.id);
    assert.equal((await confirm(waiting.id)).status, 409);
    assert.deepEqual(await readRequest(waiting.id), before);
    assert.equal(await reservations.countBy({ status: 'confirmada' }), 1);
  });

  await scenario('several people confirmed at once for the last room: only one gets it', async () => {
    const { reservation, waiting } = await fullRoom();
    const others = [];
    for (const name of ['Carla', 'Diana', 'Elena']) others.push(await book(name));
    await cancel(reservation.id);
    const responses = await Promise.all([waiting, waiting, ...others].map(({ id }) => confirm(id)));
    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409, 409, 409, 409]);
    assert.equal(await reservations.countBy({ status: 'confirmada' }), 1);
    assert.equal(await waitlist.countBy({ status: 'confirmada' }), 1);
  });

  await scenario('CA-090: a missing rate rejects the confirmation and keeps the request', async () => {
    const { reservation, waiting } = await fullRoom();
    await cancel(reservation.id);
    const before = await readRequest(waiting.id);
    const rates = source.getRepository(RoomRate);
    const rate = await rates.findOneByOrFail({ night: '2090-05-11' });
    await rates.delete(rate.id);
    const response = await confirm(waiting.id);
    await rates.insert(rate);
    assert.equal(response.status, 409);
    assert.deepEqual(response.body.rateProblems, [{ night: '2090-05-11', reason: 'tarifa_ausente' }]);
    assert.deepEqual(await readRequest(waiting.id), before);
    assert.equal(await reservations.countBy({ status: 'confirmada' }), 0);
  });

  await scenario('a failure while confirming rolls the reservation back', async () => {
    const { reservation, waiting } = await fullRoom();
    await cancel(reservation.id);
    await source.query(
      "CREATE TRIGGER fail_waitlist BEFORE UPDATE ON waitlist_request FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced'",
    );
    try {
      assert.equal((await confirm(waiting.id)).status, 500);
    } finally {
      await source.query('DROP TRIGGER fail_waitlist');
    }
    assert.equal(await reservations.countBy({ status: 'confirmada' }), 0);
    assert.equal((await readRequest(waiting.id)).status, 'en_espera');
  });

  await scenario('a request expires the day after its arrival date', async () => {
    const { reservation, waiting } = await fullRoom();
    await cancel(reservation.id);
    at('10', '23:59');
    await refresh();
    assert.equal((await readRequest(waiting.id)).status, 'en_espera');
    assert.equal((await list('?status=vigente')).length, 1);
    at('11', '00:00');
    assert.equal((await confirm(waiting.id)).status, 409); // Even before the job marks it.
    await refresh();
    assert.equal((await readRequest(waiting.id)).status, 'vencida');
    assert.deepEqual(await list('?status=vigente'), []);
    assert.equal((await confirm(waiting.id)).status, 409);
  });

  await scenario('withdraws a request and lists the waiting ones in order of arrival', async () => {
    const { waiting } = await fullRoom();
    const second = await book('Carla Ríos');
    const third = await book('Diana Sosa');
    const response = await withdraw(second.id);
    assert.equal(response.status, 200);
    assert.equal(response.body.status, 'retirada');
    assert.equal((await confirm(second.id)).status, 409);
    const page = async (query) => (await request('GET', `/solicitudes-en-espera${query}`, reception)).body;
    const first = await page('?status=en_espera&limit=1');
    assert.deepEqual(
      first.items.map(({ id }) => id),
      [waiting.id],
    );
    const next = await page(`?status=en_espera&limit=1&cursor=${first.nextCursor}`);
    assert.deepEqual(
      next.items.map(({ id }) => id),
      [third.id],
    );
    assert.equal(next.nextCursor, null);
    assert.equal((await page('')).items.length, 3);
  });

  await scenario('CA-079: late departure from 12:30, without changing the stay', async () => {
    const { id } = await book();
    at('10', '15:00');
    assert.equal((await post(`/reservas/${id}/check-in`, reception, {})).status, 200);
    const before = (await request('GET', `/reservas/${id}`, reception)).body;
    at('12', '12:29');
    await refresh();
    assert.deepEqual(await list(), []);
    at('12', '12:30');
    await refresh();
    await refresh();
    const [notice, ...rest] = await list('?type=salida_tardia');
    assert.deepEqual(rest, []);
    assert.equal(notice.reservationId, id);
    assert.equal(notice.waitlistRequestId, null);
    assert.equal(notice.stay.departure, '2090-05-12');
    assert.deepEqual(await list('', admin), [notice]);
    assert.deepEqual((await request('GET', `/reservas/${id}`, reception)).body, before);
    const exit = await post(`/reservas/${id}/check-out`, reception, { operationalState: 'en_limpieza' });
    assert.equal(exit.status, 200);
    await refresh();
    assert.deepEqual(await list('?status=vigente'), []);
  });

  await scenario('CA-082: possible no-show from 22:00, without releasing the nights', async () => {
    const { id, resultado, ...before } = await book();
    assert.equal(resultado, 'reserva_confirmada');
    at('10', '21:59');
    await refresh();
    assert.deepEqual(await list(), []);
    at('10', '22:00');
    await refresh();
    const [notice] = await list('?type=posible_ausencia');
    assert.equal(notice.reservationId, id);
    assert.deepEqual(await list('', admin), [notice]);
    assert.deepEqual((await request('GET', `/reservas/${id}`, reception)).body, { id, ...before });
    assert.equal((await book('Beatriz Paz')).resultado, 'solicitud_en_espera');
    assert.equal((await post(`/reservas/${id}/confirmar-ausencia`)).status, 200);
    await refresh();
    const open = await list('?status=vigente');
    assert.deepEqual(
      open.map(({ type: noticeType }) => noticeType),
      ['disponibilidad'],
    );
  });

  await scenario('CA-002, CA-089: permissions, and no way of writing notices', async () => {
    const { reservation, waiting } = await fullRoom();
    await cancel(reservation.id);
    await refresh();
    const before = await list();
    const [{ id }] = before;
    for (const [method, path] of [
      ['GET', '/avisos'],
      ['GET', '/solicitudes-en-espera'],
      ['POST', `/solicitudes-en-espera/${waiting.id}/confirmar`],
      ['POST', `/solicitudes-en-espera/${waiting.id}/retirar`],
    ]) {
      assert.equal((await request(method, path)).status, 401, `${method} ${path}`);
    }
    for (const token of [admin, reception]) {
      for (const [method, path] of [
        ['POST', '/avisos'],
        ['PATCH', `/avisos/${id}`],
        ['PUT', `/avisos/${id}`],
        ['DELETE', `/avisos/${id}`],
        ['POST', `/avisos/${id}/marcar`],
      ]) {
        const body = method === 'DELETE' ? undefined : { status: 'cerrado' };
        assert.equal((await request(method, path, token, body)).status, 404, `${method} ${path}`);
      }
    }
    assert.deepEqual(await list(), before);
    for (const query of ['?type=otro', '?status=abierto', '?limit=0']) {
      assert.equal((await request('GET', `/avisos${query}`, reception)).status, 400, query);
    }
  });
});
