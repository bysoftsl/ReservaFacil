import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { hash } from 'bcrypt';
import mysql from 'mysql2/promise';
import { DataSource } from 'typeorm';
import { RoomRatesService } from '../../dist/application/use-cases/room-rates.service.js';
import { StaffAccountsService } from '../../dist/application/use-cases/staff-accounts.service.js';
import { RoomState } from '../../dist/domain/stay-state-machine.js';
import { Guest } from '../../dist/infrastructure/persistence/typeorm/entities/guest.entity.js';
import { Reservation } from '../../dist/infrastructure/persistence/typeorm/entities/reservation.entity.js';
import { RoomBlock } from '../../dist/infrastructure/persistence/typeorm/entities/room-block.entity.js';
import { RoomRate } from '../../dist/infrastructure/persistence/typeorm/entities/room-rate.entity.js';
import { RoomType } from '../../dist/infrastructure/persistence/typeorm/entities/room-type.entity.js';
import { Room } from '../../dist/infrastructure/persistence/typeorm/entities/room.entity.js';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import ormconfig from '../../dist/infrastructure/persistence/typeorm/ormconfig.js';
import { configureHttpApp } from '../../dist/interfaces/http/configure-http-app.js';
import { assertContract } from './support/contract.mjs';

const PASSWORD = 'acceptance-password';

// Acceptance criteria (docs/spec.md, section 8) of tasks 1 to 8, over HTTP.
// Uses the .env connection, but only its own temporary database.
test('acceptance criteria available up to task 8', { timeout: 60000 }, async (t) => {
  const database = `reservafacil_acceptance_${randomUUID().replaceAll('-', '')}`;
  const options = ormconfig.default.options;
  const connection = await mysql.createConnection({
    host: options.host,
    port: options.port,
    user: options.username,
    password: options.password,
  });
  const source = new DataSource({ ...options, database });
  let created = false;
  let app;
  t.after(async () => {
    try {
      if (app) await app.close();
      if (source.isInitialized) await source.destroy();
    } finally {
      try {
        if (created) await connection.query('DROP DATABASE ??', [database]);
      } finally {
        await connection.end();
      }
    }
  });
  await connection.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [database]);
  created = true;
  await source.initialize();
  await source.runMigrations();

  process.env.DB_NAME = database;
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = randomBytes(48).toString('base64url');
  const { AppModule } = await import('../../dist/app.module.js');
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureHttpApp(app);
  await app.listen(0, '127.0.0.1');
  const baseUrl = `${await app.getUrl()}/api/v1`;

  const request = async (method, path, token, body) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    const { status, headers } = response;
    assertContract({ method, path: `/api/v1${path}`, requestBody: body, status, headers, text });
    const json = text === '' ? undefined : JSON.parse(text);
    return { status, headers, body: json };
  };

  const users = source.getRepository(StaffUser);
  const rooms = source.getRepository(Room);
  const types = source.getRepository(RoomType);
  const passwordHash = await hash(PASSWORD, 4);
  await users.save([
    users.create({ username: 'administracion', passwordHash, role: 'administrador' }),
    users.create({ username: 'recepcion', passwordHash, role: 'recepcionista' }),
    users.create({ username: 'inactiva', passwordHash, role: 'recepcionista', active: false }),
  ]);
  const login = (username, password = PASSWORD) => request('POST', '/auth/login', undefined, { username, password });
  let admin = (await login('administracion')).body.accessToken;
  const reception = (await login('recepcion')).body.accessToken;
  let type;
  let room;

  await t.test('CA-001: active accounts of both roles obtain a usable JWT', async () => {
    for (const token of [admin, reception]) assert.equal((await request('GET', '/habitaciones', token)).status, 200);
  });

  await t.test('RF-001: wrong password, unknown and inactive accounts are indistinguishable', async () => {
    const answers = await Promise.all([login('recepcion', 'otra'), login('desconocida'), login('inactiva')]);
    for (const { status, body } of answers) {
      assert.equal(status, 400);
      assert.deepEqual({ ...body, instance: '' }, { ...answers[0].body, instance: '' });
    }
  });

  await t.test('CA-002: every protected operation rejects an unauthenticated request', async () => {
    for (const [method, path] of [
      ['GET', '/tipos-habitacion'],
      ['GET', '/tipos-habitacion/1'],
      ['POST', '/tipos-habitacion'],
      ['PATCH', '/tipos-habitacion/1'],
      ['POST', '/tipos-habitacion/1/desactivar'],
      ['GET', '/habitaciones'],
      ['GET', '/habitaciones/1'],
      ['POST', '/habitaciones'],
      ['PATCH', '/habitaciones/1'],
      ['POST', '/habitaciones/1/desactivar'],
      ['PATCH', '/habitaciones/1/estado-operativo'],
      ['POST', '/habitaciones/1/bloqueos'],
      ['GET', '/bloqueos/1'],
      ['PATCH', '/bloqueos/1'],
      ['DELETE', '/bloqueos/1'],
      ['GET', '/usuarios/1'],
      ['POST', '/usuarios'],
      ['PATCH', '/usuarios/1'],
      ['POST', '/usuarios/1/desactivar'],
      ['GET', '/disponibilidad'],
      ['GET', '/tarifas'],
      ['GET', '/tarifas/1'],
      ['POST', '/tarifas'],
      ['POST', '/tarifas/rango'],
      ['PATCH', '/tarifas/1'],
    ]) {
      const response = await request(method, path);
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.equal(response.headers.get('www-authenticate'), 'Bearer');
    }
  });

  await t.test(
    'CA-004: the administrator creates an account that can log in, without exposing its password',
    async () => {
      const input = { username: 'nueva', password: 'doce-letras!', role: 'recepcionista' };
      const response = await request('POST', '/usuarios', admin, input);
      assert.equal(response.status, 201);
      const { id } = response.body;
      assert.equal(response.headers.get('location'), `/api/v1/usuarios/${id}`);
      assert.deepEqual(response.body, { id, username: 'nueva', role: 'recepcionista', active: true });
      assert.deepEqual((await request('GET', `/usuarios/${id}`, admin)).body, response.body);
      assert.match((await users.findOneByOrFail({ id })).passwordHash, /^\$2b\$10\$/);
      assert.equal((await login('nueva', input.password)).status, 200);
      assert.equal((await request('POST', '/usuarios', admin, input)).status, 409);
    },
  );

  await t.test('RF-004: rejects weak passwords, unknown roles and incomplete accounts', async () => {
    const valid = { username: 'invalida', password: 'doce-letras!', role: 'recepcionista' };
    for (const change of [
      { password: 'once-letras' },
      { password: 'a'.repeat(73) },
      { password: 'ñ'.repeat(37) },
      { password: undefined },
      { role: 'gerente' },
      { username: ' ' },
      { active: false },
    ]) {
      assert.equal((await request('POST', '/usuarios', admin, { ...valid, ...change })).status, 400);
    }
    assert.equal(await users.countBy({ username: 'invalida' }), 0);
  });

  await t.test('CA-005, CA-006: changing the role or deactivating revokes the access already granted', async () => {
    const { id } = await users.findOneByOrFail({ username: 'nueva' });
    const path = `/usuarios/${id}`;
    const before = (await login('nueva', 'doce-letras!')).body.accessToken;
    assert.equal((await request('PATCH', path, admin, { password: null })).status, 400);
    assert.equal((await request('PATCH', path, admin, { username: 'recepcion' })).status, 409);
    const changed = await request('PATCH', path, admin, { role: 'administrador', password: 'otra-clave-larga' });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.role, 'administrador');
    assert.equal((await request('GET', '/habitaciones', before)).status, 401);
    assert.equal((await login('nueva', 'doce-letras!')).status, 400);
    const after = (await login('nueva', 'otra-clave-larga')).body.accessToken;
    assert.equal((await request('GET', path, after)).status, 200);
    assert.equal((await request('POST', `${path}/desactivar`, admin)).status, 204);
    assert.equal((await request('GET', path, after)).status, 401);
    assert.equal((await login('nueva', 'otra-clave-larga')).status, 400);
    assert.equal((await request('GET', path, admin)).body.active, false);
    assert.equal((await request('PATCH', '/usuarios/999999', admin, { active: true })).status, 404);
  });

  await t.test('the last active administrator cannot be removed, even by simultaneous requests', async () => {
    const last = await users.findOneByOrFail({ username: 'administracion' });
    const path = `/usuarios/${last.id}`;
    assert.equal((await request('POST', `${path}/desactivar`, admin)).status, 409);
    assert.equal((await request('PATCH', path, admin, { active: false })).status, 409);
    assert.equal((await request('PATCH', path, admin, { role: 'recepcionista' })).status, 409);
    assert.deepEqual(await users.findOneByOrFail({ id: last.id }), last);

    const other = await users.findOneByOrFail({ username: 'nueva' });
    await users.update(other.id, { active: true });
    const accounts = app.get(StaffAccountsService);
    const results = await Promise.allSettled([accounts.deactivate(last.id), accounts.deactivate(other.id)]);
    const rejected = results.filter(({ status }) => status === 'rejected');
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.getStatus(), 409);
    assert.equal(await users.countBy({ role: 'administrador', active: true }), 1);
    await users.update(last.id, { active: true });
    await users.update(other.id, { active: false });
    // If its deactivation was the one accepted, its session was closed.
    admin = (await login('administracion')).body.accessToken;
  });

  await t.test('CA-003: reception cannot manage accounts', async () => {
    const { id } = await users.findOneByOrFail({ username: 'recepcion' });
    const before = await users.find();
    for (const [method, path, body] of [
      ['GET', `/usuarios/${id}`],
      ['POST', '/usuarios', { username: 'otra', password: 'doce-letras!', role: 'administrador' }],
      ['PATCH', `/usuarios/${id}`, { role: 'administrador' }],
      ['POST', `/usuarios/${id}/desactivar`],
    ]) {
      assert.equal((await request(method, path, reception, body)).status, 403, `${method} ${path}`);
    }
    assert.deepEqual(await users.find(), before);
  });

  await t.test('CA-007, CA-008: the administrator creates and modifies a room type', async () => {
    const response = await request('POST', '/tipos-habitacion', admin, {
      name: 'Doble',
      description: 'Dos camas',
      maxCapacity: 3,
    });
    assert.equal(response.status, 201);
    type = response.body;
    assert.equal(response.headers.get('location'), `/api/v1/tipos-habitacion/${type.id}`);
    assert.equal((await request('PATCH', `/tipos-habitacion/${type.id}`, admin, { name: 'Doble río' })).status, 200);
    assert.deepEqual((await request('GET', `/tipos-habitacion/${type.id}`, reception)).body, {
      id: type.id,
      name: 'Doble río',
      description: 'Dos camas',
      maxCapacity: 3,
      active: true,
    });
  });

  await t.test('room type names are unique, also when renaming', async () => {
    assert.equal(
      (await request('POST', '/tipos-habitacion', admin, { name: 'DOBLE RÍO', maxCapacity: 2 })).status,
      409,
    );
    const suite = await request('POST', '/tipos-habitacion', admin, { name: 'Suite', maxCapacity: 2 });
    assert.equal(suite.status, 201);
    const rename = await request('PATCH', `/tipos-habitacion/${suite.body.id}`, admin, { name: 'Doble río' });
    assert.equal(rename.status, 409);
    assert.equal((await types.findOneByOrFail({ id: suite.body.id })).name, 'Suite');
  });

  await t.test('CA-010, CA-011, CA-013: registers, modifies and lists a room with all its data', async () => {
    const input = {
      number: '101',
      roomTypeId: type.id,
      capacity: 2,
      location: 'Planta 1',
      description: 'Balcón',
      operationalState: RoomState.PendingCleaning,
    };
    const response = await request('POST', '/habitaciones', admin, input);
    assert.equal(response.status, 201);
    room = response.body;
    assert.deepEqual(room, { ...input, id: room.id, active: true });
    const change = await request('PATCH', `/habitaciones/${room.id}`, admin, { description: 'Balcón renovado' });
    assert.equal(change.status, 200);
    const list = await request('GET', '/habitaciones', reception);
    assert.deepEqual(list.body, { items: [{ ...room, description: 'Balcón renovado' }], nextCursor: null });
  });

  await t.test('CA-003: reception cannot modify rooms, types or blocks, and the data stays intact', async () => {
    const before = [await types.find(), await rooms.find()];
    for (const [method, path, body] of [
      ['POST', '/tipos-habitacion', { name: 'Suite', maxCapacity: 2 }],
      ['PATCH', `/tipos-habitacion/${type.id}`, { name: 'Suite' }],
      ['PATCH', `/habitaciones/${room.id}`, { description: 'Otra' }],
      ['POST', `/habitaciones/${room.id}/bloqueos`, { startsOn: '2027-01-10' }],
    ]) {
      assert.equal((await request(method, path, reception, body)).status, 403, `${method} ${path}`);
    }
    assert.deepEqual([await types.find(), await rooms.find()], before);
  });

  await t.test('CA-014: both roles move a room through the cleaning cycle', async () => {
    const path = `/habitaciones/${room.id}/estado-operativo`;
    for (const [token, operationalState] of [
      [reception, RoomState.Cleaning],
      [admin, RoomState.PendingCleaning],
      [admin, RoomState.Cleaning],
      [reception, RoomState.Ready],
    ]) {
      assert.equal((await request('PATCH', path, token, { operationalState })).status, 200);
      assert.equal((await request('GET', `/habitaciones/${room.id}`, token)).body.operationalState, operationalState);
    }
  });

  await t.test('CA-095: a room cannot be registered as occupied', async () => {
    const response = await request('POST', '/habitaciones', admin, {
      number: '102',
      roomTypeId: type.id,
      capacity: 2,
      location: 'Planta 1',
      operationalState: RoomState.Occupied,
    });
    assert.equal(response.status, 422);
    assert.equal(await rooms.countBy({ number: '102' }), 0);
  });

  await t.test('two simultaneous registrations of the same number leave a single room', async () => {
    const register = () =>
      request('POST', '/habitaciones', admin, {
        number: '103',
        roomTypeId: type.id,
        capacity: 2,
        location: 'Planta 1',
        operationalState: RoomState.Ready,
      });
    const responses = await Promise.all([register(), register()]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
    assert.equal(await rooms.countBy({ number: '103' }), 1);
  });

  await t.test('OB-001: the 20 rooms of the hotel can be registered and read through the pages', async () => {
    for (let number = 201; number <= 218; number += 1) {
      const response = await request('POST', '/habitaciones', admin, {
        number: String(number),
        roomTypeId: type.id,
        capacity: 2,
        location: 'Planta 2',
        operationalState: RoomState.Ready,
      });
      assert.equal(response.status, 201);
    }
    const numbers = [];
    let cursor = null;
    do {
      const query = cursor === null ? '' : `&cursor=${cursor}`;
      const page = (await request('GET', `/habitaciones?limit=7${query}`, reception)).body;
      numbers.push(...page.items.map((item) => item.number));
      cursor = page.nextCursor;
    } while (cursor !== null);
    assert.equal(numbers.length, 20);
    assert.equal(new Set(numbers).size, 20);
  });

  const rates = source.getRepository(RoomRate);
  await t.test('CA-044, CA-045, CA-049: the administrator defines and modifies a rate in USD', async () => {
    const input = { roomTypeId: type.id, night: '2090-05-10', amountUsd: '95.5' };
    const response = await request('POST', '/tarifas', admin, input);
    assert.equal(response.status, 201);
    const { id } = response.body;
    assert.equal(response.headers.get('location'), `/api/v1/tarifas/${id}`);
    assert.deepEqual(response.body, { id, ...input, amountUsd: '95.50', currency: 'USD' });
    assert.equal((await request('PATCH', `/tarifas/${id}`, admin, { amountUsd: '100' })).status, 200);
    assert.deepEqual((await request('GET', `/tarifas/${id}`, reception)).body, {
      ...response.body,
      amountUsd: '100.00',
    });
  });

  await t.test('rates reject invalid data and operations without writing', async () => {
    const valid = { roomTypeId: type.id, night: '2090-06-01', amountUsd: '100' };
    for (const [change, status] of [
      [{ amountUsd: 100 }, 400],
      [{ amountUsd: '-1' }, 400],
      [{ amountUsd: '1.005' }, 400],
      [{ amountUsd: '100000000000' }, 400],
      [{ night: '2090-02-30' }, 400],
      [{ amountUsd: '0.00' }, 422],
      [{ night: '2020-01-01' }, 422],
      [{ roomTypeId: '999999' }, 404],
      [{ night: '2090-05-10' }, 409],
    ]) {
      const response = await request('POST', '/tarifas', admin, { ...valid, ...change });
      assert.equal(response.status, status, JSON.stringify(change));
    }
    const suite = await types.findOneByOrFail({ name: 'Suite' });
    await types.update(suite.id, { active: false });
    assert.equal((await request('POST', '/tarifas', admin, { ...valid, roomTypeId: suite.id })).status, 409);
    await types.update(suite.id, { active: true });
    assert.equal(await rates.count(), 1);
    await assert.rejects(rates.insert({ roomTypeId: type.id, night: '2090-05-10', amountUsd: '1' }), {
      code: 'ER_DUP_ENTRY',
    });
    await assert.rejects(rates.insert({ roomTypeId: type.id, night: '2090-06-01', amountUsd: '0' }));
  });

  await t.test('CA-003: reception reads rates but cannot write them', async () => {
    const [{ id }] = await rates.find();
    const range = { roomTypeId: type.id, startsOn: '2090-07-01', endsOn: '2090-07-03', amountUsd: '1' };
    for (const [method, path, body] of [
      ['POST', '/tarifas', { roomTypeId: type.id, night: '2090-07-01', amountUsd: '1' }],
      ['POST', '/tarifas/rango', range],
      ['POST', '/tarifas/rango', { ...range, startsOn: '2090-05-10', reemplazar: true }],
      ['PATCH', `/tarifas/${id}`, { amountUsd: '1' }],
    ]) {
      assert.equal((await request(method, path, reception, body)).status, 403);
    }
    assert.equal(await rates.count(), 1);
    assert.equal((await rates.findOneByOrFail({ id })).amountUsd, '100.00');
  });

  await t.test('a range is created whole or not at all, also when two overlap at the same time', async () => {
    const range = (startsOn, endsOn) =>
      request('POST', '/tarifas/rango', admin, { roomTypeId: type.id, startsOn, endsOn, amountUsd: '120' });
    const conflict = await range('2090-05-08', '2090-05-12');
    assert.equal(conflict.status, 409);
    assert.match(conflict.body.detail, /2090-05-10/);
    assert.equal(await rates.count(), 1);
    assert.equal((await range('2090-05-11', '2090-05-11')).status, 422);
    const responses = await Promise.all([range('2090-05-11', '2090-05-14'), range('2090-05-13', '2090-05-16')]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
    assert.equal(await rates.count(), 4);
    const { headers, body } = responses.find(({ status }) => status === 201);
    const listed = await request('GET', headers.get('location').replace('/api/v1', ''), reception);
    assert.deepEqual(listed.body, { items: body.items, nextCursor: null });
    await rates.delete(body.items.map(({ id }) => id));
  });

  await t.test('a range replaces the rates it finds only if it is authorised', async () => {
    const range = { roomTypeId: type.id, startsOn: '2090-05-09', endsOn: '2090-05-12', amountUsd: '130' };
    const [before] = await rates.find();
    for (const body of [range, { ...range, reemplazar: false }]) {
      const conflict = await request('POST', '/tarifas/rango', admin, body);
      assert.equal(conflict.status, 409);
      assert.match(conflict.body.type, /\/tarifas-existentes$/);
    }
    assert.equal((await request('POST', '/tarifas/rango', admin, { ...range, reemplazar: 'true' })).status, 400);
    assert.deepEqual(await rates.find(), [before]);

    // Two at the same time leave every shared night with one rate, the same as its neighbours.
    const responses = await Promise.all(
      ['130', '140'].map((amountUsd) =>
        request('POST', '/tarifas/rango', admin, { ...range, amountUsd, reemplazar: true }),
      ),
    );
    assert.deepEqual(
      responses.map(({ status }) => status),
      [201, 201],
    );
    const after = await rates.find({ order: { night: 'ASC' } });
    assert.deepEqual(
      after.map(({ night }) => night),
      ['2090-05-09', '2090-05-10', '2090-05-11'],
    );
    assert.equal(new Set(after.map(({ amountUsd }) => amountUsd)).size, 1);
    assert.equal(after[1].id, before.id);
    await rates.delete([after[0].id, after[2].id]);
    await rates.update(before.id, { amountUsd: before.amountUsd });
  });

  await t.test('lists rates by type and dates, with cursors bound to the filters', async () => {
    const created = await request('POST', '/tarifas/rango', admin, {
      roomTypeId: type.id,
      startsOn: '2090-05-11',
      endsOn: '2090-05-14',
      amountUsd: '120',
    });
    assert.equal(created.status, 201);
    const path = `/tarifas?roomTypeId=${type.id}&from=2090-05-10&to=2090-05-13&limit=2`;
    const first = (await request('GET', path, reception)).body;
    assert.deepEqual(
      first.items.map(({ night }) => night),
      ['2090-05-10', '2090-05-11'],
    );
    const second = (await request('GET', `${path}&cursor=${first.nextCursor}`, reception)).body;
    assert.deepEqual(
      second.items.map(({ night }) => night),
      ['2090-05-12'],
    );
    assert.equal(second.nextCursor, null);
    for (const query of ['', `?roomTypeId=${type.id}&cursor=${first.nextCursor}`, `?roomTypeId=${type.id}&cursor=x`]) {
      assert.equal((await request('GET', `/tarifas${query}`, reception)).status, 400);
    }
  });

  await t.test('CA-046, CA-090: the base amount uses the stored rates and names the nights without one', async () => {
    const service = app.get(RoomRatesService);
    assert.deepEqual(await service.calculatePrice(type.id, '2090-05-10', '2090-05-12', []), {
      ok: true,
      nights: [
        { night: '2090-05-10', amountUsd: '100.00' },
        { night: '2090-05-11', amountUsd: '120.00' },
      ],
      baseAmountUsd: '220.00',
      concepts: [],
      totalUsd: '220.00',
    });
    assert.deepEqual(await service.calculatePrice(type.id, '2090-05-13', '2090-05-15', []), {
      ok: false,
      problems: [{ night: '2090-05-14', reason: 'tarifa_ausente' }],
    });
  });

  // Reservations are written directly, to place them in any state and room.
  const reservations = source.getRepository(Reservation);
  const blocks = source.getRepository(RoomBlock);
  const guest = await source
    .getRepository(Guest)
    .save({ fullName: 'Huésped de prueba', identityDocument: '0912345678' });
  const availability = async (arrival, departure, extra = '', token = reception) =>
    request('GET', `/disponibilidad?arrival=${arrival}&departure=${departure}&guests=2${extra}`, token);
  const triple = (await request('POST', '/tipos-habitacion', admin, { name: 'Triple', maxCapacity: 3 })).body;
  const tripleRooms = [];
  for (const number of ['301', '302']) {
    const response = await request('POST', '/habitaciones', admin, {
      number,
      roomTypeId: triple.id,
      capacity: 2,
      location: 'Planta 3',
      operationalState: RoomState.PendingCleaning,
    });
    tripleRooms.push(response.body);
  }
  const [first, second] = tripleRooms;
  const reserve = (roomId, arrivalOn, departureOn, status = 'confirmada') =>
    reservations.save({
      guestId: guest.id,
      roomTypeId: triple.id,
      roomId,
      arrivalOn,
      departureOn,
      guestCount: 2,
      baseAmountUsd: '1.00',
      totalUsd: '1.00',
      status,
    });
  const summary = ({ body }) =>
    body.items.map(({ additionalReservations, rooms: free }) => [
      additionalReservations,
      free.map(({ number }) => number),
    ]);
  const onlyTriple = `&roomTypeId=${triple.id}`;
  const blockRoom = (roomId, startsOn, endsOn) =>
    request('POST', `/habitaciones/${roomId}/bloqueos`, admin, { startsOn, endsOn });

  await t.test(
    'CA-018: both roles see the free rooms of every suitable type, with price or missing rates',
    async () => {
      for (const token of [admin, reception]) {
        const response = await availability('2090-05-10', '2090-05-12', '', token);
        assert.equal(response.status, 200);
        const byName = Object.fromEntries(response.body.items.map((item) => [item.name, item]));
        assert.equal(byName['Doble río'].additionalReservations, 20);
        assert.equal(byName['Doble río'].baseAmountUsd, '220.00');
        assert.deepEqual(byName['Doble río'].rateProblems, []);
        assert.deepEqual(byName.Triple, {
          roomTypeId: triple.id,
          name: 'Triple',
          additionalReservations: 2,
          rooms: tripleRooms.map(({ id, number, capacity, location, description }) => ({
            id,
            number,
            capacity,
            location,
            description,
          })),
          baseAmountUsd: null,
          concepts: [],
          totalUsd: null,
          currency: 'USD',
          rateProblems: [
            { night: '2090-05-10', reason: 'tarifa_ausente' },
            { night: '2090-05-11', reason: 'tarifa_ausente' },
          ],
        });
      }
    },
  );

  await t.test('availability rejects invalid queries', async () => {
    for (const [query, status] of [
      ['', 400],
      ['?arrival=2090-02-30&departure=2090-03-02&guests=2', 400],
      ['?arrival=2090-05-10&departure=2090-05-12&guests=0', 400],
      ['?arrival=2090-05-10&departure=2090-05-10&guests=2', 422],
      ['?arrival=2020-05-10&departure=2020-05-12&guests=2', 422],
      ['?arrival=2090-01-01&departure=2090-04-02&guests=2', 422],
      [`?arrival=2090-05-10&departure=2090-05-12&guests=4${onlyTriple}`, 422],
      ['?arrival=2090-05-10&departure=2090-05-12&guests=2&roomTypeId=999999', 404],
    ]) {
      assert.equal((await request('GET', `/disponibilidad${query}`, reception)).status, status, query);
    }
  });

  await t.test('CA-025, CA-026: assigned and unassigned reservations take up availability, others do not', async () => {
    for (const status of ['finalizada', 'no_se_presento', 'cancelada']) {
      await reserve(first.id, '2090-08-10', '2090-08-12', status);
    }
    assert.deepEqual(summary(await availability('2090-08-10', '2090-08-12', onlyTriple)), [[2, ['301', '302']]]);
    await reserve(first.id, '2090-08-10', '2090-08-12', 'en_estancia');
    assert.deepEqual(summary(await availability('2090-08-10', '2090-08-12', onlyTriple)), [[1, ['302']]]);
    await reserve(null, '2090-08-11', '2090-08-13');
    assert.deepEqual(summary(await availability('2090-08-10', '2090-08-12', onlyTriple)), [[0, []]]);
    assert.deepEqual(summary(await availability('2090-08-12', '2090-08-13', onlyTriple)), [[1, ['301']]]);
    assert.deepEqual(summary(await availability('2090-08-13', '2090-08-14', onlyTriple)), [[2, ['301', '302']]]);
    await reservations.createQueryBuilder().delete().execute();
  });

  await t.test('CA-015 to CA-017, CA-066, CA-067: blocks take up availability until released', async () => {
    const firstBlock = await blockRoom(first.id, '2090-08-10', '2090-08-11');
    const secondBlock = await blockRoom(second.id, '2090-08-11');
    assert.deepEqual([firstBlock.status, secondBlock.status], [201, 201]);
    assert.deepEqual(summary(await availability('2090-08-10', '2090-08-11', onlyTriple)), [[1, ['302']]]);
    assert.deepEqual(summary(await availability('2090-08-11', '2090-08-12', onlyTriple)), [[1, ['301']]]);
    assert.deepEqual(summary(await availability('2090-08-10', '2090-08-12', onlyTriple)), [[0, []]]);
    for (const { body } of [firstBlock, secondBlock]) {
      assert.equal((await request('DELETE', `/bloqueos/${body.id}`, admin)).status, 204);
    }
    assert.deepEqual(summary(await availability('2090-08-10', '2090-08-12', onlyTriple)), [[2, ['301', '302']]]);
    assert.equal((await blockRoom(first.id, '2020-01-01')).status, 422);
  });

  await t.test('CA-072: a change cannot take the assigned room from a reservation', async () => {
    const reservation = await reserve(first.id, '2090-08-10', '2090-08-12');
    const before = [await rooms.find(), await types.find(), await blocks.find(), await reservations.find()];
    for (const [method, path, body] of [
      ['POST', `/habitaciones/${first.id}/bloqueos`, { startsOn: '2090-08-11', endsOn: '2090-08-20' }],
      ['POST', `/habitaciones/${first.id}/bloqueos`, { startsOn: '2090-01-01' }],
      ['POST', `/habitaciones/${first.id}/desactivar`],
      ['POST', `/tipos-habitacion/${triple.id}/desactivar`],
      ['PATCH', `/habitaciones/${first.id}`, { capacity: 1 }],
      ['PATCH', `/habitaciones/${first.id}`, { roomTypeId: type.id }],
    ]) {
      assert.equal((await request(method, path, admin, body)).status, 409, `${method} ${path}`);
    }
    assert.deepEqual([await rooms.find(), await types.find(), await blocks.find(), await reservations.find()], before);
    await reservations.delete(reservation.id);
    assert.equal((await request('POST', `/habitaciones/${first.id}/desactivar`, admin)).status, 200);
    assert.deepEqual(summary(await availability('2090-08-10', '2090-08-12', onlyTriple)), [[1, ['302']]]);
    assert.equal((await request('PATCH', `/habitaciones/${first.id}`, admin, { active: true })).status, 200);
  });

  await t.test(
    'CA-073, CA-074: two simultaneous blocks cannot take both rooms from an unassigned reservation',
    async () => {
      await reserve(null, '2090-08-10', '2090-08-12');
      const before = await blocks.count();
      const responses = await Promise.all(tripleRooms.map(({ id }) => blockRoom(id, '2090-08-11', '2090-08-12')));
      assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
      assert.equal(await blocks.count(), before + 1);
      assert.equal(await reservations.countBy({ status: 'confirmada' }), 1);
    },
  );
});
