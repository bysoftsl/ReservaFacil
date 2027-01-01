import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HotelCalendarAdapter } from '../../dist/infrastructure/adapters/time/hotel-calendar.adapter.js';
import { ReservationChangeRequest } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-change-request.entity.js';
import { ReservationPriceLine } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price-line.entity.js';
import { ReservationPrice } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price.entity.js';
import { Reservation } from '../../dist/infrastructure/persistence/typeorm/entities/reservation.entity.js';
import { RoomBlock } from '../../dist/infrastructure/persistence/typeorm/entities/room-block.entity.js';
import { Room } from '../../dist/infrastructure/persistence/typeorm/entities/room.entity.js';
import { startTestApi } from './support/test-api.mjs';

test('check-in, check-out and no-shows (task 11)', { timeout: 60000 }, async (t) => {
  // The hotel clock is the only thing replaced: the tests need to move through the hours of a stay.
  let clock = { date: '2090-05-01', time: '10:00' };
  t.mock.method(HotelCalendarAdapter.prototype, 'now', () => clock);
  const at = (date, time) => {
    clock = { date: `2090-05-${date}`, time };
  };

  const { source, request, admin, reception } = await startTestApi(t, 'stays');
  const reservations = source.getRepository(Reservation);
  const changes = source.getRepository(ReservationChangeRequest);
  const rooms = source.getRepository(Room);

  const created = async (path, body) => {
    const response = await request('POST', path, admin, body);
    assert.equal(response.status, 201, `${path}: ${JSON.stringify(response.body)}`);
    return response.body;
  };
  const type = await created('/tipos-habitacion', { name: 'Doble', maxCapacity: 2 });
  const newRoom = (number) =>
    created('/habitaciones', {
      number,
      roomTypeId: type.id,
      capacity: 2,
      location: 'Planta 1',
      operationalState: 'lista_para_ocupar',
    });
  const room = await newRoom('101');
  await created('/tarifas/rango', {
    roomTypeId: type.id,
    startsOn: '2090-05-01',
    endsOn: '2090-05-31',
    amountUsd: '100',
  });

  const book = async (arrival = '10', departure = '12', option = { roomId: room.id }) => {
    const { resultado, ...body } = await created('/reservas', {
      ...option,
      arrival: `2090-05-${arrival}`,
      departure: `2090-05-${departure}`,
      guests: 2,
      guest: { fullName: 'Ana Vera', identityDocument: '0912345678' },
    });
    return { resultado, ...body };
  };
  const reserve = async (...args) => {
    const { resultado, ...reservation } = await book(...args);
    assert.equal(resultado, 'reserva_confirmada');
    return reservation;
  };
  const read = async (id) => (await request('GET', `/reservas/${id}`, reception)).body;
  const roomState = async (id = room.id) => (await rooms.findOneByOrFail({ id })).operationalState;
  const checkIn = (id, body = {}, token = reception) => request('POST', `/reservas/${id}/check-in`, token, body);
  const checkOut = (id, operationalState = 'pendiente_de_limpieza', token = reception) =>
    request('POST', `/reservas/${id}/check-out`, token, { operationalState });
  const noShow = (id) => request('POST', `/reservas/${id}/confirmar-ausencia`, reception);
  const modify = (id, body) => request('PATCH', `/reservas/${id}`, reception, body);
  const freeRooms = async (arrival, departure) => {
    const query = `arrival=2090-05-${arrival}&departure=2090-05-${departure}&guests=2`;
    const response = await request('GET', `/disponibilidad?${query}`, reception);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return JSON.stringify(response.body).match(/"number":"\d+"/g)?.length ?? 0;
  };
  const inStay = async (arrival = '10', departure = '12') => {
    at(arrival, '15:00');
    const reservation = await reserve(arrival, departure);
    assert.equal((await checkIn(reservation.id)).status, 200);
    return reservation;
  };
  /** Runs a scenario on an empty calendar with the room ready. */
  const scenario = (name, run) =>
    t.test(name, async () => {
      at('01', '10:00');
      for (const repository of [
        changes,
        ...[ReservationPriceLine, ReservationPrice].map((entity) => source.getRepository(entity)),
        reservations,
        source.getRepository(RoomBlock),
      ]) {
        await repository.createQueryBuilder().delete().execute();
      }
      await rooms.update(room.id, { operationalState: 'lista_para_ocupar' });
      await run();
    });
  const assertUnchanged = async (id, operation, status) => {
    const before = [await read(id), await roomState()];
    const response = await operation();
    assert.equal(response.status, status, JSON.stringify(response.body));
    assert.deepEqual([await read(id), await roomState()], before);
  };

  await scenario('CA-096, CA-097: out of service stops the check-in, but neither reservations nor blocks', async () => {
    const path = `/habitaciones/${room.id}/estado-operativo`;
    const change = (operationalState, token = admin) => request('PATCH', path, token, { operationalState });
    const outOfService = 'fuera_de_servicio_o_mantenimiento';
    const { id } = await reserve('10', '12');
    for (const initial of ['lista_para_ocupar', 'pendiente_de_limpieza', 'en_limpieza']) {
      await rooms.update(room.id, { operationalState: initial });
      assert.equal((await change(outOfService)).status, 200);
      assert.equal(await roomState(), outOfService);
    }

    assert.equal(await freeRooms('15', '17'), 1);
    assert.equal((await reserve('15', '17')).roomId, room.id);
    const block = await created(`/habitaciones/${room.id}/bloqueos`, {
      startsOn: '2090-05-20',
      endsOn: '2090-05-22',
    });
    assert.equal(await freeRooms('20', '22'), 0);
    assert.equal(await roomState(), outOfService);
    assert.equal((await request('DELETE', `/bloqueos/${block.id}`, admin)).status, 204);
    assert.equal(await roomState(), outOfService);

    at('10', '15:00');
    await assertUnchanged(id, () => checkIn(id), 409);
    await assertUnchanged(id, () => change('pendiente_de_limpieza', reception), 403);
    assert.equal((await change('pendiente_de_limpieza')).status, 200);
    await assertUnchanged(id, () => checkIn(id), 409);
    for (const state of ['en_limpieza', 'lista_para_ocupar']) {
      assert.equal((await change(state, reception)).status, 200);
    }
    assert.equal((await checkIn(id)).status, 200);
    await assertUnchanged(id, () => change(outOfService), 409);
  });

  await scenario('requires a session and valid data', async () => {
    const { id } = await reserve();
    for (const [method, path] of [
      ['POST', 'check-in'],
      ['POST', 'check-out'],
      ['POST', 'confirmar-ausencia'],
      ['PATCH', 'huesped'],
    ]) {
      assert.equal((await request(method, `/reservas/${id}/${path}`)).status, 401, path);
    }
    assert.equal((await checkIn(id, { anticipado: 'true' })).status, 400);
    assert.equal((await checkIn(id, { hora: '15:00' })).status, 400);
    assert.equal((await checkOut(id, 'sucia')).status, 400);
    assert.equal((await checkIn('999999')).status, 404);
    assert.equal((await checkOut('999999')).status, 404);
    assert.equal((await noShow('999999')).status, 404);
  });

  await scenario('CA-063 and CA-043: a whole stay, with both roles', async () => {
    const reservation = await reserve();
    at('10', '15:00');
    const entry = await checkIn(reservation.id);
    assert.equal(entry.status, 200);
    const { checkedInAt } = entry.body.reserva;
    assert.ok(Math.abs(Date.now() - Date.parse(checkedInAt)) < 30000);
    assert.deepEqual(entry.body, {
      reserva: { ...reservation, status: 'en_estancia', checkedInAt },
      habitacion: { ...room, operationalState: 'ocupada' },
    });
    assert.deepEqual(await read(reservation.id), entry.body.reserva);
    assert.equal(await roomState(), 'ocupada');

    at('12', '12:00');
    const exit = await checkOut(reservation.id, 'pendiente_de_limpieza', admin);
    assert.equal(exit.status, 200);
    assert.deepEqual(exit.body, {
      reserva: { ...entry.body.reserva, status: 'finalizada', checkedOutAt: exit.body.reserva.checkedOutAt },
      habitacion: { ...room, operationalState: 'pendiente_de_limpieza' },
      saldo: {
        totalUsd: '200.00',
        paidUsd: '0.00',
        refundedUsd: '0.00',
        netPaidUsd: '0.00',
        pendingUsd: '200.00',
        creditUsd: '0.00',
        currency: 'USD',
      },
    });
    assert.ok(exit.body.reserva.checkedOutAt >= checkedInAt);
    assert.deepEqual(await read(reservation.id), exit.body.reserva);
    assert.equal(await roomState(), 'pendiente_de_limpieza');
  });

  await scenario('CA-041, CA-042: needs an assigned room that is ready', async () => {
    const reservation = await reserve('10', '12', { roomTypeId: type.id });
    at('10', '15:00');
    await assertUnchanged(reservation.id, () => checkIn(reservation.id), 409);
    const assigned = await request('PUT', `/reservas/${reservation.id}/habitacion`, reception, { roomId: room.id });
    assert.equal(assigned.status, 200);
    await rooms.update(room.id, { operationalState: 'pendiente_de_limpieza' });
    await assertUnchanged(reservation.id, () => checkIn(reservation.id), 409);
  });

  await scenario('CA-076: an early check-in has to be authorised', async () => {
    const { id } = await reserve();
    at('10', '14:00');
    await assertUnchanged(id, () => checkIn(id), 409);
    const response = await checkIn(id, { anticipado: true });
    assert.equal(response.status, 200);
    assert.equal(response.body.reserva.arrival, '2090-05-10');
    assert.equal(response.body.reserva.departure, '2090-05-12');
  });

  await scenario('CA-077, CA-078: on another day the dates are changed first', async () => {
    const { id } = await reserve('10', '13');
    at('09', '16:00');
    await assertUnchanged(id, () => checkIn(id, { anticipado: true }), 409);
    at('11', '15:00');
    await assertUnchanged(id, () => checkIn(id), 409);
    assert.equal((await modify(id, { arrival: '2090-05-11' })).body.resultado, 'reserva_actualizada');
    const response = await checkIn(id);
    assert.equal(response.status, 200);
    assert.equal(response.body.reserva.arrival, '2090-05-11');
  });

  await scenario('CA-080: an early departure releases the remaining nights', async () => {
    const { id } = await inStay('09', '12');
    at('10', '11:00');
    assert.equal(await freeRooms('10', '12'), 0);
    const { reserva } = (await checkOut(id, 'en_limpieza')).body;
    assert.equal(reserva.status, 'finalizada');
    assert.equal(reserva.departure, '2090-05-12');
    assert.equal(reserva.baseAmountUsd, '300.00');
    assert.equal(await freeRooms('10', '12'), 1);
    await reserve('10', '12');
  });

  await scenario('CA-081: an extra night needs availability', async () => {
    const { id } = await inStay();
    assert.equal((await modify(id, { departure: '2090-05-13' })).body.reserva.departure, '2090-05-13');
    await reserve('13', '14');
    await assertUnchanged(id, () => modify(id, { departure: '2090-05-14' }), 409);
  });

  await scenario('CA-083: a no-show releases the nights and keeps the room state', async () => {
    const { id } = await reserve();
    at('10', '21:59');
    await assertUnchanged(id, () => noShow(id), 409);
    at('10', '22:00');
    assert.equal(await freeRooms('10', '12'), 0);
    const response = await noShow(id);
    assert.equal(response.status, 200);
    assert.equal(response.body.status, 'no_se_presento');
    assert.equal(await roomState(), 'lista_para_ocupar');
    assert.equal(await freeRooms('10', '12'), 1);
  });

  await scenario('CA-092, CA-093: incompatible operations change nothing', async () => {
    const { id } = await inStay();
    at('10', '22:30');
    for (const operation of [
      () => checkIn(id),
      () => noShow(id),
      () => request('POST', `/reservas/${id}/cancelar`, admin, {}),
      () => checkOut(id, 'lista_para_ocupar'),
      () => checkOut(id, 'ocupada'),
      () => checkOut(id, 'fuera_de_servicio_o_mantenimiento'),
    ]) {
      await assertUnchanged(id, operation, 409);
    }
    assert.equal((await checkOut(id)).status, 200);
    await rooms.update(room.id, { operationalState: 'lista_para_ocupar' });
    for (const status of ['finalizada', 'no_se_presento', 'cancelada', 'confirmada']) {
      await reservations.update(id, { status });
      if (status !== 'confirmada') await assertUnchanged(id, () => checkIn(id), 409);
      await assertUnchanged(id, () => checkOut(id), 409);
    }
  });

  await scenario('a failure after changing the reservation rolls everything back', async () => {
    const { id } = await reserve();
    at('10', '15:00');
    await source.query(
      "CREATE TRIGGER fail_room BEFORE UPDATE ON room FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced'",
    );
    try {
      await assertUnchanged(id, () => checkIn(id), 500);
    } finally {
      await source.query('DROP TRIGGER fail_room');
    }
    assert.equal((await checkIn(id)).status, 200);
  });

  await scenario('simultaneous check-ins and check-outs are registered once', async () => {
    const { id } = await reserve();
    at('10', '15:00');
    const statuses = async (operation) =>
      (await Promise.all(Array.from({ length: 8 }, operation))).map(({ status }) => status).sort();
    const once = [200, ...new Array(7).fill(409)];
    assert.deepEqual(await statuses(() => checkIn(id)), once);
    assert.deepEqual(await statuses(() => checkOut(id)), once);
  });

  await scenario('a check-in annuls the pending change of the reservation', async () => {
    const { id } = await reserve();
    await reserve('12', '14');
    assert.equal((await modify(id, { departure: '2090-05-13' })).body.resultado, 'cambio_pendiente');
    at('10', '15:00');
    assert.equal((await checkIn(id)).status, 200);
    assert.equal((await changes.findOneByOrFail({ reservationId: id })).status, 'anulada');
  });

  await scenario('the room of a guest who has not left is not offered tonight', async () => {
    const { id } = await inStay();
    at('12', '12:29');
    assert.equal(await freeRooms('12', '13'), 1);
    at('12', '12:30');
    assert.equal(await freeRooms('12', '13'), 0);
    assert.equal(await freeRooms('13', '14'), 1);
    at('14', '09:00');
    assert.equal(await freeRooms('14', '15'), 0);
    assert.equal((await book('14', '15')).resultado, 'solicitud_en_espera');
    for (const change of [
      { active: false },
      { roomTypeId: (await created('/tipos-habitacion', { name: 'Suite', maxCapacity: 2 })).id },
    ]) {
      assert.equal((await request('PATCH', `/habitaciones/${room.id}`, admin, change)).status, 409);
    }
    // The guest's own overdue room does not prevent extending the stay.
    assert.equal((await modify(id, { departure: '2090-05-15' })).status, 200);
    at('15', '13:00');
    assert.equal((await checkOut(id)).status, 200);
    assert.equal(await freeRooms('15', '16'), 1);
  });

  await scenario('an overdue guest does not block the commitments already made for that room', async () => {
    const { id } = await inStay();
    const next = await reserve('12', '14');
    at('12', '15:00');
    await assertUnchanged(next.id, () => checkIn(next.id), 409); // The room is still occupied.
    const longer = await modify(next.id, { departure: '2090-05-15' });
    assert.equal(longer.body.resultado, 'reserva_actualizada');
    assert.equal(
      (
        await request('POST', `/habitaciones/${room.id}/bloqueos`, admin, {
          startsOn: '2090-05-20',
          endsOn: '2090-05-21',
        })
      ).status,
      201,
    );
    const other = await newRoom('102');
    assert.equal((await modify(next.id, { roomId: other.id })).status, 200);
    assert.equal((await checkIn(next.id)).status, 200);
    assert.equal(await freeRooms('12', '13'), 0);
    assert.equal((await checkOut(id)).status, 200);
    assert.equal(await freeRooms('12', '13'), 1);
  });

  await scenario('corrects the guest data of an active reservation only', async () => {
    const reservation = await reserve();
    const other = await reserve('15', '16');
    const correct = (body) => request('PATCH', `/reservas/${reservation.id}/huesped`, reception, body);
    for (const body of [{}, { fullName: null }, { fullName: ' ' }, { email: 'no' }, { edad: 3 }]) {
      assert.equal((await correct(body)).status, 400, JSON.stringify(body));
    }
    const response = await correct({ fullName: 'Ana Vera Ruiz', email: 'ana@example.com' });
    assert.equal(response.status, 200);
    const guest = { ...reservation.guest, fullName: 'Ana Vera Ruiz', email: 'ana@example.com' };
    assert.deepEqual(response.body, { ...reservation, guest });
    assert.equal((await correct({ email: null })).body.guest.email, null);
    assert.deepEqual(await read(other.id), other);
    await reservations.update(reservation.id, { status: 'finalizada' });
    assert.equal((await correct({ phone: '099' })).status, 409);
  });
});
