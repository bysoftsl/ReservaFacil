import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { hash } from 'bcrypt';
import mysql from 'mysql2/promise';
import { DataSource } from 'typeorm';
import { StaffAccountsService } from '../../dist/application/use-cases/staff-accounts.service.js';
import { RoomState } from '../../dist/domain/stay-state-machine.js';
import { RoomBlock } from '../../dist/infrastructure/persistence/typeorm/entities/room-block.entity.js';
import { RoomType } from '../../dist/infrastructure/persistence/typeorm/entities/room-type.entity.js';
import { Room } from '../../dist/infrastructure/persistence/typeorm/entities/room.entity.js';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import ormconfig from '../../dist/infrastructure/persistence/typeorm/ormconfig.js';
import { configureHttpApp } from '../../dist/interfaces/http/configure-http-app.js';

const PASSWORD = 'acceptance-password';

// Acceptance criteria (docs/spec.md, section 8) of tasks 1 to 6, over HTTP and with the configuration used in
// production: INVENTORY_TEST_WRITES=false. Uses the .env connection, but only its own temporary database.
test('acceptance criteria available up to task 6', { timeout: 60000 }, async (t) => {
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
  process.env.INVENTORY_TEST_WRITES = 'false';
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
    const requestId = response.headers.get('x-request-id');
    assert.ok(requestId, `${method} ${path} has no X-Request-Id`);
    const json = text === '' ? undefined : JSON.parse(text);
    if (response.status >= 400) {
      assert.match(response.headers.get('content-type'), /^application\/problem\+json\b/);
      assert.equal(json.status, response.status);
      assert.equal(json.instance, `urn:uuid:${requestId}`);
    }
    return { status: response.status, headers: response.headers, body: json };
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
  const admin = (await login('administracion')).body.accessToken;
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

  await t.test('RF-065: operations that could affect reservations stay closed by default', async () => {
    const before = [await types.find(), await rooms.find()];
    for (const [method, path, body] of [
      ['POST', `/tipos-habitacion/${type.id}/desactivar`],
      ['PATCH', `/tipos-habitacion/${type.id}`, { maxCapacity: 2 }],
      ['POST', `/habitaciones/${room.id}/desactivar`],
      ['PATCH', `/habitaciones/${room.id}`, { active: false }],
      ['PATCH', `/habitaciones/${room.id}`, { capacity: 1 }],
      ['POST', `/habitaciones/${room.id}/bloqueos`, { startsOn: '2027-01-10' }],
    ]) {
      const response = await request(method, path, admin, body);
      assert.equal(response.status, 409, `${method} ${path}`);
      assert.match(response.body.detail, /RF-065/);
    }
    assert.deepEqual([await types.find(), await rooms.find()], before);
    assert.equal(await source.getRepository(RoomBlock).count(), 0);
  });
});
