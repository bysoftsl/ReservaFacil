import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hash } from 'bcrypt';
import { ReservationChangeRequest } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-change-request.entity.js';
import { ReservationPriceLine } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price-line.entity.js';
import { ReservationPrice } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price.entity.js';
import { Reservation } from '../../dist/infrastructure/persistence/typeorm/entities/reservation.entity.js';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import { WaitlistRequest } from '../../dist/infrastructure/persistence/typeorm/entities/waitlist-request.entity.js';
import { startTestApi } from './support/test-api.mjs';

test('assigning, modifying and cancelling reservations (task 10)', { timeout: 60000 }, async (t) => {
  const { source, request, admin, reception } = await startTestApi(t, 'changes');
  const reservations = source.getRepository(Reservation);
  const changes = source.getRepository(ReservationChangeRequest);
  const waitlist = source.getRepository(WaitlistRequest);

  const created = async (path, body) => {
    const response = await request('POST', path, admin, body);
    assert.equal(response.status, 201, `${path}: ${JSON.stringify(response.body)}`);
    return response.body;
  };
  const newType = async (name, numbers, amountUsd) => {
    const type = await created('/tipos-habitacion', { name, maxCapacity: 2 });
    const rooms = [];
    for (const number of numbers) {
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
    await created('/tarifas/rango', { roomTypeId: type.id, startsOn: '2090-05-10', endsOn: '2090-05-20', amountUsd });
    return { type, rooms };
  };
  const double = await newType('Doble', ['101'], '100');
  const suite = await newType('Suite', ['201', '202'], '250');
  const [room] = double.rooms;

  const reserve = async (option, arrival = '2090-05-10', departure = '2090-05-12') => {
    const guest = { fullName: 'Ana Vera', identityDocument: '0912345678' };
    const { resultado, ...reservation } = await created('/reservas', {
      ...option,
      arrival,
      departure,
      guests: 2,
      guest,
    });
    assert.equal(resultado, 'reserva_confirmada');
    return reservation;
  };
  const modify = (id, body, token = reception) => request('PATCH', `/reservas/${id}`, token, body);
  const read = async (id) => (await request('GET', `/reservas/${id}`, reception)).body;
  const clean = async () => {
    for (const repository of [
      changes,
      waitlist,
      ...[ReservationPriceLine, ReservationPrice].map((entity) => source.getRepository(entity)),
      reservations,
    ]) {
      await repository.createQueryBuilder().delete().execute();
    }
  };
  /** A reservation followed by another one in the same room, with an extension pending of approval. */
  const pendingExtension = async () => {
    const reservation = await reserve({ roomId: room.id });
    const blocker = await reserve({ roomId: room.id }, '2090-05-12', '2090-05-14');
    const response = await modify(reservation.id, { departure: '2090-05-13' });
    assert.equal(response.status, 201);
    assert.equal(response.body.resultado, 'cambio_pendiente');
    return { reservation, blocker, change: response.body.solicitudDeCambio, response };
  };

  await t.test('CA-002, CA-003, CA-094: permissions', async () => {
    const reservation = await reserve({ roomId: room.id });
    for (const [method, path] of [
      ['GET', '/reservas'],
      ['PATCH', '/reservas/1'],
      ['PUT', '/reservas/1/habitacion'],
      ['POST', '/reservas/1/cancelar'],
      ['GET', '/solicitudes-de-cambio'],
      ['GET', '/solicitudes-de-cambio/1'],
      ['POST', '/solicitudes-de-cambio/1/aprobar'],
      ['POST', '/solicitudes-de-cambio/1/rechazar'],
    ]) {
      assert.equal((await request(method, path)).status, 401, `${method} ${path}`);
    }
    for (const [method, path] of [
      ['POST', `/reservas/${reservation.id}/cancelar`],
      ['GET', '/solicitudes-de-cambio'],
      ['POST', '/solicitudes-de-cambio/1/aprobar'],
      ['POST', '/solicitudes-de-cambio/1/rechazar'],
    ]) {
      assert.equal((await request(method, path, reception)).status, 403, `${method} ${path}`);
    }
    assert.deepEqual(await read(reservation.id), reservation);
    await clean();
  });

  await t.test('CA-021: assigns a room later, without taking the one of another reservation', async () => {
    const reservation = await reserve({ roomTypeId: suite.type.id });
    const taken = await reserve({ roomId: suite.rooms[0].id });
    const assign = (roomId) => request('PUT', `/reservas/${reservation.id}/habitacion`, reception, { roomId });
    assert.equal((await assign(taken.roomId)).status, 409);
    assert.equal((await assign(room.id)).status, 422);
    const response = await assign(suite.rooms[1].id);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { ...reservation, roomId: suite.rooms[1].id });
    assert.deepEqual(await read(reservation.id), response.body);
    await clean();
  });

  await t.test('CA-029: modifies dates and type with availability, and recalculates the amount', async () => {
    const reservation = await reserve({ roomId: room.id });
    const longer = await modify(reservation.id, { departure: '2090-05-13' });
    assert.equal(longer.status, 200);
    assert.deepEqual(longer.body, {
      resultado: 'reserva_actualizada',
      reserva: { ...reservation, departure: '2090-05-13', baseAmountUsd: '300.00', totalUsd: '300.00' },
    });
    const moved = await modify(reservation.id, { roomTypeId: suite.type.id });
    assert.equal(moved.body.reserva.baseAmountUsd, '750.00');
    assert.equal(moved.body.reserva.roomId, null);
    assert.deepEqual(await read(reservation.id), moved.body.reserva);
    await clean();
  });

  await t.test('CA-075, CA-090: invalid changes leave the reservation intact', async () => {
    const reservation = await reserve({ roomId: room.id });
    for (const [body, status] of [
      [{}, 400],
      [{ departure: null }, 400],
      [{ status: 'cancelada' }, 400],
      [{ roomId: room.id, roomTypeId: double.type.id }, 400],
      [{ departure: '2090-05-10' }, 422],
      [{ departure: '2090-05-09' }, 422],
      [{ arrival: '2020-05-10' }, 422],
      [{ guests: 3 }, 422],
      [{ departure: '2090-05-21' }, 409],
    ]) {
      const response = await modify(reservation.id, body);
      assert.equal(response.status, status, JSON.stringify(body));
      if (body.departure === '2090-05-21') {
        assert.deepEqual(response.body.rateProblems, [{ night: '2090-05-20', reason: 'tarifa_ausente' }]);
      }
    }
    assert.deepEqual(await read(reservation.id), reservation);
    assert.equal(await changes.count(), 0);
    await clean();
  });

  await t.test('CA-032: a change of reception without availability waits for approval', async () => {
    const { reservation, change, response } = await pendingExtension();
    assert.equal(response.headers.get('location'), `/api/v1/solicitudes-de-cambio/${change.id}`);
    assert.equal(change.status, 'pendiente');
    assert.deepEqual(await read(reservation.id), reservation);
    for (const token of [admin, reception]) {
      assert.deepEqual((await request('GET', `/solicitudes-de-cambio/${change.id}`, token)).body, change);
    }
    const list = await request('GET', '/solicitudes-de-cambio?status=pendiente', admin);
    assert.deepEqual(list.body, { items: [change], nextCursor: null });
    assert.equal((await modify(reservation.id, { departure: '2090-05-14' })).status, 409);

    const users = source.getRepository(StaffUser);
    const passwordHash = await hash('another-password', 4);
    await users.save(users.create({ username: 'otra', passwordHash, role: 'recepcionista' }));
    const login = await request('POST', '/auth/login', undefined, { username: 'otra', password: 'another-password' });
    const other = login.body.accessToken;
    assert.equal((await request('GET', `/solicitudes-de-cambio/${change.id}`, other)).status, 403);
    await clean();
  });

  await t.test('CA-033: approves and updates the reservation when a room is free again', async () => {
    const { reservation, blocker, change } = await pendingExtension();
    const cancelled = await request('POST', `/reservas/${blocker.id}/cancelar`, admin, { reason: 'Viaje suspendido' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.cancellationReason, 'Viaje suspendido');
    const response = await request('POST', `/solicitudes-de-cambio/${change.id}/aprobar`, admin);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      resultado: 'reserva_actualizada',
      reserva: { ...reservation, departure: '2090-05-13', baseAmountUsd: '300.00', totalUsd: '300.00' },
    });
    const resolved = (await request('GET', `/solicitudes-de-cambio/${change.id}`, admin)).body;
    assert.equal(resolved.status, 'aprobada');
    assert.ok(resolved.resolvedBy && resolved.resolvedAt);
    await clean();
  });

  const authorised = { cancelarSinDisponibilidad: true };

  await t.test('CA-102: an administrator has to authorise that a change cancels the reservation', async () => {
    const { reservation, change } = await pendingExtension();
    const approve = (body) => request('POST', `/solicitudes-de-cambio/${change.id}/aprobar`, admin, body);
    for (const rest of [undefined, {}, { cancelarSinDisponibilidad: false }]) {
      for (const response of [
        await approve(rest),
        await modify(reservation.id, { departure: '2090-05-13', ...rest }, admin),
      ]) {
        assert.equal(response.status, 409);
        assert.equal(response.body.type, 'https://api.reservafacil.example/problemas/cancelacion-sin-autorizar');
      }
    }
    for (const value of [null, 'true', 1]) {
      assert.equal((await approve({ cancelarSinDisponibilidad: value })).status, 400);
    }
    assert.equal((await modify(reservation.id, authorised, admin)).status, 400);
    assert.deepEqual(await read(reservation.id), reservation);
    assert.equal((await changes.findOneByOrFail({ id: change.id })).status, 'pendiente');
    assert.equal(await waitlist.count(), 0);
    await clean();
  });

  await t.test('CA-103: the authorisation changes nothing with a room, nor for reception', async () => {
    const { reservation, blocker } = await pendingExtension();
    await request('POST', `/reservas/${blocker.id}/cancelar`, admin);
    const updated = await modify(reservation.id, { departure: '2090-05-13', ...authorised }, admin);
    assert.equal(updated.body.resultado, 'reserva_actualizada');
    await reserve({ roomId: room.id }, '2090-05-13', '2090-05-14');
    const asked = await modify(reservation.id, { departure: '2090-05-14', ...authorised });
    assert.equal(asked.status, 201);
    assert.equal((await read(reservation.id)).status, 'confirmada');
    await clean();
  });

  await t.test('CA-034, CA-035: without availability the reservation is cancelled and the option waits', async () => {
    for (const viaApproval of [true, false]) {
      const { reservation, change } = await pendingExtension();
      const response = viaApproval
        ? await request('POST', `/solicitudes-de-cambio/${change.id}/aprobar`, admin, authorised)
        : await modify(reservation.id, { departure: '2090-05-13', ...authorised }, admin);
      assert.equal(response.status, 200);
      const { resultado, reserva, solicitudEnEspera } = response.body;
      assert.equal(resultado, 'reserva_cancelada_y_en_espera');
      assert.deepEqual(reserva, { ...reservation, status: 'cancelada' });
      assert.equal(solicitudEnEspera.departure, '2090-05-13');
      assert.equal(solicitudEnEspera.originalReservationId, reservation.id);
      assert.deepEqual(solicitudEnEspera.guest, reservation.guest);
      const waiting = await request('GET', `/solicitudes-en-espera/${solicitudEnEspera.id}`, reception);
      assert.deepEqual(waiting.body, solicitudEnEspera);
      assert.equal((await changes.findOneByOrFail({ id: change.id })).status, viaApproval ? 'aprobada' : 'anulada');
      await clean();
    }
  });

  await t.test('CA-064, CA-065: if the waiting request cannot be saved, nothing changes', async () => {
    const { reservation, change } = await pendingExtension();
    await source.query(`ALTER TABLE waitlist_request ADD CONSTRAINT chk_test CHECK (guest_count <> 2)`);
    try {
      const approval = await request('POST', `/solicitudes-de-cambio/${change.id}/aprobar`, admin, authorised);
      assert.equal(approval.status, 500);
      const direct = await modify(reservation.id, { departure: '2090-05-13', ...authorised }, admin);
      assert.equal(direct.status, 500);
    } finally {
      await source.query('ALTER TABLE waitlist_request DROP CONSTRAINT chk_test');
    }
    assert.deepEqual(await read(reservation.id), reservation);
    assert.equal((await changes.findOneByOrFail({ id: change.id })).status, 'pendiente');
    assert.equal(await waitlist.count(), 0);
    await clean();
  });

  await t.test('PA-004: a rejected or annulled change leaves the reservation alone', async () => {
    const { reservation, change } = await pendingExtension();
    const rejected = await request('POST', `/solicitudes-de-cambio/${change.id}/rechazar`, admin);
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.status, 'rechazada');
    assert.deepEqual(await read(reservation.id), reservation);
    const second = (await modify(reservation.id, { departure: '2090-05-13' })).body.solicitudDeCambio;
    assert.equal((await modify(reservation.id, { guests: 1 })).status, 200);
    assert.equal((await request('POST', `/solicitudes-de-cambio/${second.id}/aprobar`, admin)).status, 409);
    assert.equal((await changes.findOneByOrFail({ id: second.id })).status, 'anulada');
    await clean();
  });

  await t.test('CA-036, CA-092: cancels once, frees the room and never cancels a guest in the hotel', async () => {
    const reservation = await reserve({ roomId: room.id });
    const cancel = (id) => request('POST', `/reservas/${id}/cancelar`, admin);
    assert.equal((await cancel(reservation.id)).status, 200);
    assert.equal((await cancel(reservation.id)).status, 409);
    const again = await reserve({ roomId: room.id });
    await reservations.update(again.id, { status: 'en_estancia' });
    assert.equal((await cancel(again.id)).status, 409);
    assert.equal((await modify(again.id, { guests: 1 }, admin)).status, 409);
    const extended = await modify(again.id, { departure: '2090-05-13' });
    assert.equal(extended.body.reserva.departure, '2090-05-13');
    assert.equal(extended.body.reserva.status, 'en_estancia');
    await clean();
  });

  await t.test('CA-028: lists reservations by state, with cursors bound to the filter', async () => {
    const ids = [];
    for (const day of [10, 11, 12])
      ids.push((await reserve({ roomId: room.id }, `2090-05-${day}`, `2090-05-${day + 1}`)).id);
    await request('POST', `/reservas/${ids[1]}/cancelar`, admin);
    const first = (await request('GET', '/reservas?status=confirmada&limit=1', reception)).body;
    assert.deepEqual(first.items, [await read(ids[0])]);
    const rest = await request('GET', `/reservas?status=confirmada&limit=1&cursor=${first.nextCursor}`, reception);
    assert.deepEqual(rest.body, { items: [await read(ids[2])], nextCursor: null });
    assert.equal((await request('GET', `/reservas?cursor=${first.nextCursor}`, reception)).status, 400);
    assert.equal((await request('GET', '/reservas?status=otro', reception)).status, 400);
    assert.equal((await request('GET', '/reservas', reception)).body.items.length, 3);
    await clean();
  });

  await t.test('RF-027: simultaneous changes to the same free room are not both applied', async () => {
    const first = await reserve({ roomId: suite.rooms[0].id });
    const second = await reserve({ roomId: suite.rooms[1].id });
    const responses = await Promise.all([first, second].map(({ id }) => modify(id, { roomId: room.id })));
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
    assert.equal(await reservations.countBy({ roomId: room.id }), 1);
    await clean();
  });

  await t.test('two simultaneous approvals resolve the request once', async () => {
    const { change } = await pendingExtension();
    const approve = () => request('POST', `/solicitudes-de-cambio/${change.id}/aprobar`, admin, authorised);
    const responses = await Promise.all([approve(), approve()]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409]);
    assert.equal(await waitlist.count(), 1);
  });
});
