import mysql from 'mysql2/promise';
import ormconfig from '../../dist/infrastructure/persistence/typeorm/ormconfig.js';
import { expect, hotelDate, stay, test } from './support/api.mjs';

const ARRIVAL = '2091-03-10';
const DEPARTURE = '2091-03-12';

test('CA-019, CA-030 and CA-039: reserve, wait for the same room and confirm when it is released', async ({ api }) => {
  const { room } = await api.prepareRoom('2091-03-01', '2091-03-31');
  const first = await api.send('POST', '/reservas', api.reception, stay({ roomId: room.id }, ARRIVAL, DEPARTURE));
  expect(first.status).toBe(201);
  expect(first.location).toBe(`/api/v1/reservas/${first.body.id}`);
  expect(first.body).toMatchObject({ resultado: 'reserva_confirmada', status: 'confirmada', roomId: room.id });

  const body = stay({ roomId: room.id }, '2091-03-11', '2091-03-13', 'Luis Mora');
  const second = await api.send('POST', '/reservas', api.reception, body);
  expect(second.status).toBe(201);
  expect(second.location).toBe(`/api/v1/solicitudes-en-espera/${second.body.id}`);
  expect(second.body).toMatchObject({ resultado: 'solicitud_en_espera', status: 'en_espera' });

  const waiting = `/solicitudes-en-espera/${second.body.id}`;
  expect((await api.send('POST', `${waiting}/confirmar`, api.reception)).status).toBe(409);
  await api.ok('POST', `/reservas/${first.body.id}/cancelar`, api.admin, { reason: 'Cambio de planes' });
  // Releasing the room does not confirm anything by itself.
  expect((await api.ok('GET', waiting, api.reception)).status).toBe('en_espera');

  const confirmed = await api.send('POST', `${waiting}/confirmar`, api.reception);
  expect(confirmed.status).toBe(201);
  expect(confirmed.location).toBe(`/api/v1/reservas/${confirmed.body.id}`);
  expect(confirmed.body).toMatchObject({ status: 'confirmada', roomId: room.id, guest: body.guest });
  expect(await api.ok('GET', waiting, api.reception)).toMatchObject({
    status: 'confirmada',
    confirmedReservationId: confirmed.body.id,
  });
});

test.describe('CA-027 and CA-027-bis: two simultaneous requests for the last room', () => {
  for (const [name, options] of [
    ['both for the room', ({ room }) => [{ roomId: room.id }, { roomId: room.id }]],
    ['both for the type', ({ type }) => [{ roomTypeId: type.id }, { roomTypeId: type.id }]],
    ['one of each', ({ room, type }) => [{ roomId: room.id }, { roomTypeId: type.id }]],
  ]) {
    test(name, async ({ api }) => {
      const prepared = await api.prepareRoom('2091-03-01', '2091-03-31');
      const { host, port, username: user, password } = ormconfig.default.options;
      const database = process.env.E2E_DATABASE;
      const connect = () => mysql.createConnection({ host, port, user, password, database });
      const [holder, observer] = [await connect(), await connect()];
      let responses;
      try {
        // Holds the inventory lock until both requests are seen waiting for it.
        await holder.beginTransaction();
        await holder.query('SELECT id FROM availability_guard WHERE id = 1 FOR UPDATE');
        const pending = Promise.all(
          options(prepared).map((option, index) =>
            api.send('POST', '/reservas', api.reception, stay(option, ARRIVAL, DEPARTURE, `Titular ${index}`)),
          ),
        );
        try {
          await expect.poll(() => guardWaits(observer, database), { intervals: [250], timeout: 10000 }).toBe(2);
        } finally {
          await holder.rollback();
          responses = await pending;
        }
        expect(responses.map(({ status }) => status)).toEqual([201, 201]);
        expect(responses.map(({ body }) => body.resultado).sort()).toEqual([
          'reserva_confirmada',
          'solicitud_en_espera',
        ]);
        for (const [index, { body, location }] of responses.entries()) {
          const saved = await api.ok('GET', location.replace('/api/v1', ''), api.reception);
          expect(saved.id).toBe(body.id);
          expect(saved.guest.fullName).toBe(`Titular ${index}`);
        }
        for (const table of ['reservation', 'waitlist_request']) {
          const [[{ total }]] = await observer.query('SELECT COUNT(*) AS total FROM ?? WHERE room_type_id = ?', [
            table,
            prepared.type.id,
          ]);
          expect(Number(total), table).toBe(1);
        }
      } finally {
        await Promise.all([holder.end(), observer.end()]);
      }
    });
  }
});

/** Transactions waiting for the inventory lock. MariaDB and MySQL expose them in different tables. */
async function guardWaits(connection, database) {
  const [[{ version }]] = await connection.query('SELECT VERSION() AS version');
  const [[{ waits }]] = /mariadb/i.test(version)
    ? await connection.query(
        `SELECT COUNT(DISTINCT w.requesting_trx_id) AS waits FROM information_schema.INNODB_LOCK_WAITS w
           JOIN information_schema.INNODB_LOCKS l ON l.lock_id = w.requested_lock_id WHERE l.lock_table = ?`,
        [`\`${database}\`.\`availability_guard\``],
      )
    : await connection.query(
        `SELECT COUNT(DISTINCT w.requesting_engine_transaction_id) AS waits FROM performance_schema.data_lock_waits w
           JOIN performance_schema.data_locks l ON l.engine_lock_id = w.requesting_engine_lock_id
          WHERE l.object_schema = ? AND l.object_name = 'availability_guard'`,
        [database],
      );
  return Number(waits);
}

test('CA-090: without a rate for every night nothing is created', async ({ api }) => {
  const { type, room } = await api.prepareRoom('2091-03-01', '2091-03-11');
  const response = await api.send('POST', '/reservas', api.reception, stay({ roomId: room.id }, ARRIVAL, DEPARTURE));
  expect(response.status).toBe(409);
  expect(response.body).toMatchObject({
    title: 'Tarifas inválidas',
    roomTypeId: type.id,
    rateProblems: [{ night: '2091-03-11', reason: 'tarifa_ausente' }],
  });
  const query = `arrival=${ARRIVAL}&departure=${DEPARTURE}&guests=2&roomTypeId=${type.id}`;
  const { items } = await api.ok('GET', `/disponibilidad?${query}`, api.reception);
  expect(items[0]).toMatchObject({ additionalReservations: 1, totalUsd: null });
  const waiting = await api.ok('GET', '/solicitudes-en-espera?limit=100', api.reception);
  expect(waiting.items.filter(({ roomTypeId }) => roomTypeId === type.id)).toEqual([]);
});

test('CA-043 and CA-093: check-in, payment and check-out with a permitted room state', async ({ api }) => {
  const today = hotelDate();
  const { room } = await api.prepareRoom(today, hotelDate(3));
  const { id } = await api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, today, hotelDate(1)));
  // Expressly early, so that the test does not depend on the time at which it runs.
  const entry = await api.ok('POST', `/reservas/${id}/check-in`, api.reception, { anticipado: true });
  expect([entry.reserva.status, entry.habitacion.operationalState]).toEqual(['en_estancia', 'ocupada']);
  const payment = { type: 'pago_completo', amountUsd: '80.00', method: 'efectivo' };
  await api.ok('POST', `/reservas/${id}/movimientos`, api.reception, payment);

  for (const operationalState of ['lista_para_ocupar', 'ocupada', 'fuera_de_servicio_o_mantenimiento']) {
    const rejected = await api.send('POST', `/reservas/${id}/check-out`, api.reception, { operationalState });
    expect(rejected.status, operationalState).toBe(409);
  }
  expect((await api.ok('GET', `/reservas/${id}`, api.reception)).status).toBe('en_estancia');
  expect((await api.ok('GET', `/habitaciones/${room.id}`, api.reception)).operationalState).toBe('ocupada');

  const exit = await api.ok('POST', `/reservas/${id}/check-out`, api.reception, { operationalState: 'en_limpieza' });
  expect([exit.reserva.status, exit.habitacion.operationalState]).toEqual(['finalizada', 'en_limpieza']);
  expect(exit.saldo).toMatchObject({ paidUsd: '80.00', pendingUsd: '0.00' });
});
