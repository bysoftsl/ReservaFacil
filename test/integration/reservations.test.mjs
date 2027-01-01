import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { RESERVATIONS_PORT } from '../../dist/application/ports/out/reservations.port.js';
import { Guest } from '../../dist/infrastructure/persistence/typeorm/entities/guest.entity.js';
import { ReservationPriceLine } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price-line.entity.js';
import { ReservationPrice } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price.entity.js';
import { Reservation } from '../../dist/infrastructure/persistence/typeorm/entities/reservation.entity.js';
import { RoomRate } from '../../dist/infrastructure/persistence/typeorm/entities/room-rate.entity.js';
import { WaitlistRequest } from '../../dist/infrastructure/persistence/typeorm/entities/waitlist-request.entity.js';
import { startTestApi } from './support/test-api.mjs';

test('reservations and waiting list (task 9)', { timeout: 60000 }, async (t) => {
  const { app, source, database, request, admin, reception } = await startTestApi(t, 'reservations');
  const reservations = source.getRepository(Reservation);
  const waitlist = source.getRepository(WaitlistRequest);
  const guests = source.getRepository(Guest);
  const rates = source.getRepository(RoomRate);

  const type = (await request('POST', '/tipos-habitacion', admin, { name: 'Doble', maxCapacity: 3 })).body;
  const room = (
    await request('POST', '/habitaciones', admin, {
      number: '101',
      roomTypeId: type.id,
      capacity: 2,
      location: 'Planta 1',
      operationalState: 'pendiente_de_limpieza',
    })
  ).body;
  for (const [night, amountUsd] of [
    ['2090-05-10', '100'],
    ['2090-05-11', '120'],
  ]) {
    assert.equal((await request('POST', '/tarifas', admin, { roomTypeId: type.id, night, amountUsd })).status, 201);
  }

  const requestFor = (option, name = 'Ana Vera', change = {}) => ({
    arrival: '2090-05-10',
    departure: '2090-05-12',
    guests: 2,
    guest: { fullName: name, identityDocument: `0${name.length}12345678` },
    ...option,
    ...change,
  });
  const reserve = (body, token = reception) => request('POST', '/reservas', token, body);
  const byRoom = { roomId: room.id };
  const byType = { roomTypeId: type.id };
  const clean = async () => {
    for (const repository of [
      waitlist,
      ...[ReservationPriceLine, ReservationPrice].map((entity) => source.getRepository(entity)),
      reservations,
    ])
      await repository.createQueryBuilder().delete().execute();
    await guests.createQueryBuilder().delete().execute();
  };
  const counts = async () => [await reservations.count(), await waitlist.count(), await guests.count()];

  await t.test('CA-002: requires authentication', async () => {
    for (const [method, path] of [
      ['POST', '/reservas'],
      ['GET', '/reservas/1'],
      ['GET', '/solicitudes-en-espera/1'],
    ]) {
      assert.equal((await request(method, path)).status, 401);
    }
  });

  await t.test('CA-019, CA-020, CA-023: both roles confirm by room and by type, without optional data', async () => {
    for (const [token, option, roomId] of [
      [reception, byRoom, room.id],
      [admin, byType, null],
    ]) {
      const body = requestFor(option);
      const response = await reserve(body, token);
      assert.equal(response.status, 201);
      const { resultado, ...reservation } = response.body;
      assert.equal(resultado, 'reserva_confirmada');
      assert.deepEqual(reservation, {
        ...body,
        id: reservation.id,
        roomTypeId: type.id,
        roomId,
        status: 'confirmada',
        guest: { ...body.guest, phone: null, email: null, notes: null },
        baseAmountUsd: '220.00',
        totalUsd: '220.00',
        cancellationReason: null,
        checkedInAt: null,
        checkedOutAt: null,
        currency: 'USD',
      });
      assert.equal(response.headers.get('location'), `/api/v1/reservas/${reservation.id}`);
      assert.deepEqual((await request('GET', `/reservas/${reservation.id}`, reception)).body, reservation);
      await clean();
    }
  });

  await t.test(
    'CA-030, CA-031: without availability the request waits with all its data, even without rates',
    async () => {
      assert.equal((await reserve(requestFor(byType))).status, 201);
      const guest = {
        fullName: 'Luis Mora',
        identityDocument: '000123',
        phone: '+593 99 123 4567',
        email: 'luis@example.com',
        notes: 'Llega tarde',
      };
      // The stay includes nights without a rate: what is missing is the room, so the request still waits.
      const body = requestFor(byRoom, '', { departure: '2090-05-14', guest });
      const response = await reserve(body);
      assert.equal(response.status, 201);
      const { resultado, ...waiting } = response.body;
      assert.equal(resultado, 'solicitud_en_espera');
      assert.equal(response.headers.get('location'), `/api/v1/solicitudes-en-espera/${waiting.id}`);
      assert.deepEqual(waiting, {
        ...body,
        id: waiting.id,
        roomTypeId: type.id,
        status: 'en_espera',
        requestedAt: waiting.requestedAt,
        originalReservationId: null,
        confirmedReservationId: null,
      });
      assert.ok(Math.abs(Date.now() - Date.parse(waiting.requestedAt)) < 60000);
      assert.deepEqual((await request('GET', `/solicitudes-en-espera/${waiting.id}`, reception)).body, waiting);
      assert.deepEqual(await counts(), [1, 1, 2]);
      await clean();
    },
  );

  await t.test('CA-090: a missing rate rejects the reservation and names the nights', async () => {
    const response = await reserve(requestFor(byRoom, 'Ana Vera', { departure: '2090-05-13' }));
    assert.equal(response.status, 409);
    assert.match(response.headers.get('content-type'), /^application\/problem\+json\b/);
    assert.equal(response.body.type, 'https://api.reservafacil.example/problemas/tarifas-invalidas');
    assert.equal(response.body.roomTypeId, type.id);
    assert.deepEqual(response.body.rateProblems, [{ night: '2090-05-12', reason: 'tarifa_ausente' }]);
    assert.ok(!JSON.stringify(response.body).includes('220.00'));
    assert.deepEqual(await counts(), [0, 0, 0]);
  });

  await t.test('CA-022, CA-024, CA-075: rejects invalid requests without writing', async () => {
    const valid = requestFor(byRoom);
    for (const [change, status] of [
      [{ guest: undefined }, 400],
      [{ guest: [] }, 400],
      [{ guest: { fullName: 'Ana Vera' } }, 400],
      [{ guest: { identityDocument: '1' } }, 400],
      [{ guest: { ...valid.guest, fullName: ' ' } }, 400],
      [{ guest: { ...valid.guest, email: 'x' } }, 400],
      [{ guest: { ...valid.guest, extra: 1 } }, 400],
      [{ guests: '2' }, 400],
      [{ roomId: undefined }, 400],
      [{ roomTypeId: type.id }, 400],
      [{ departure: '2090-05-10' }, 422],
      [{ departure: '2090-05-09' }, 422],
      [{ arrival: '2020-05-10' }, 422],
      [{ guests: 3 }, 422],
      [{ roomId: '999999' }, 404],
    ]) {
      assert.equal((await reserve({ ...valid, ...change })).status, status, JSON.stringify(change));
    }
    assert.deepEqual(await counts(), [0, 0, 0]);
    assert.equal((await request('GET', '/reservas/999999', reception)).status, 404);
    assert.equal((await request('GET', '/solicitudes-en-espera/999999', reception)).status, 404);
  });

  await t.test('a later rate change or a repeated guest does not alter a confirmed reservation', async () => {
    const first = (await reserve(requestFor(byRoom))).body;
    const rate = await rates.findOneByOrFail({ night: '2090-05-10' });
    assert.equal((await request('PATCH', `/tarifas/${rate.id}`, admin, { amountUsd: '500' })).status, 200);
    const sameDocument = { ...first.guest, fullName: 'Ana Vera Ríos' };
    assert.equal((await reserve(requestFor(byRoom, '', { guest: sameDocument }))).status, 201);
    const stored = (await request('GET', `/reservas/${first.id}`, reception)).body;
    assert.equal(stored.baseAmountUsd, '220.00');
    assert.equal(stored.guest.fullName, 'Ana Vera');
    await request('PATCH', `/tarifas/${rate.id}`, admin, { amountUsd: '100' });
    await clean();
  });

  await t.test('RF-065: a reservation created through the API protects its room', async () => {
    await reserve(requestFor(byType));
    const block = { startsOn: '2090-05-11', endsOn: '2090-05-12' };
    assert.equal((await request('POST', `/habitaciones/${room.id}/bloqueos`, admin, block)).status, 409);
    await clean();
  });

  await t.test('a failure while saving leaves neither a guest nor a reservation', async () => {
    await source.query('ALTER TABLE reservation ADD CONSTRAINT chk_test CHECK (guest_count <> 1)');
    try {
      assert.equal((await reserve(requestFor(byRoom, 'Ana Vera', { guests: 1 }))).status, 500);
      assert.deepEqual(await counts(), [0, 0, 0]);
    } finally {
      await source.query('ALTER TABLE reservation DROP CONSTRAINT chk_test');
    }
  });

  // MariaDB and MySQL expose the InnoDB lock waits in different tables.
  const guardWaits = async () => {
    const [{ version }] = await source.query('SELECT VERSION() AS version');
    const [{ waits }] = /mariadb/i.test(version)
      ? await source.query(
          `SELECT COUNT(*) AS waits FROM information_schema.INNODB_LOCK_WAITS w
             JOIN information_schema.INNODB_LOCKS l ON l.lock_id = w.requested_lock_id WHERE l.lock_table = ?`,
          [`\`${database}\`.\`availability_guard\``],
        )
      : await source.query(
          `SELECT COUNT(*) AS waits FROM performance_schema.data_lock_waits w
             JOIN performance_schema.data_locks l ON l.engine_lock_id = w.requesting_engine_lock_id
            WHERE l.object_schema = ? AND l.object_name = 'availability_guard'`,
          [database],
        );
    return Number(waits);
  };

  for (const [name, optionA, optionB] of [
    ['room and room', byRoom, byRoom],
    ['type and type', byType, byType],
    ['room and type', byRoom, byType],
  ]) {
    await t.test(`CA-027, CA-027-bis: real contention for the last room (${name})`, async () => {
      await clean();
      // The first transaction that holds the inventory guard stops here until the other one is seen waiting for it.
      const port = app.get(RESERVATIONS_PORT);
      const original = port.transaction;
      let release;
      const barrier = new Promise((resolve) => {
        release = resolve;
      });
      let entered = 0;
      port.transaction = (operation) =>
        original.call(port, async (tx) => {
          entered += 1;
          if (entered === 1) await barrier;
          return operation(tx);
        });
      let responses;
      try {
        const pending = Promise.all([reserve(requestFor(optionA, 'Ana')), reserve(requestFor(optionB, 'Beatriz'))]);
        try {
          const deadline = Date.now() + 10000;
          // MariaDB only refreshes its lock tables when they have not been read for 100 ms: without waiting before the
          // first read too, it could still show the lock waits of the previous case.
          do {
            assert.ok(Date.now() < deadline, 'No transaction was seen waiting for the inventory guard.');
            await delay(250);
          } while ((await guardWaits()) === 0);
          assert.equal(entered, 1);
        } finally {
          release();
          responses = await pending;
        }
      } finally {
        delete port.transaction;
      }

      assert.deepEqual(
        responses.map(({ status }) => status),
        [201, 201],
      );
      assert.deepEqual(responses.map(({ body }) => body.resultado).sort(), [
        'reserva_confirmada',
        'solicitud_en_espera',
      ]);
      assert.deepEqual(await counts(), [1, 1, 2]);
      for (const [index, guestName] of ['Ana', 'Beatriz'].entries()) {
        const [, collection, id] = /^\/api\/v1\/([a-z-]+)\/(\d+)$/.exec(responses[index].headers.get('location'));
        const repository = collection === 'reservas' ? reservations : waitlist;
        const stored = await repository.findOneOrFail({ where: { id }, relations: { guest: true } });
        assert.equal(stored.guest.fullName, guestName);
      }
    });
  }

  await t.test('more simultaneous requests than database connections still end in one reservation', async () => {
    await clean();
    const responses = await Promise.all(
      Array.from({ length: 25 }, (_, index) => reserve(requestFor(index % 2 ? byRoom : byType, `Titular ${index}`))),
    );
    assert.ok(responses.every(({ status }) => status === 201));
    assert.deepEqual(await counts(), [1, 24, 25]);
  });
});
