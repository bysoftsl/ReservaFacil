import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { hash } from 'bcrypt';
import mysql from 'mysql2/promise';
import { DataSource } from 'typeorm';
import { INVENTORY_PORT } from '../../dist/application/ports/out/inventory.port.js';
import { ChangeStayStateUseCase } from '../../dist/application/use-cases/change-stay-state.use-case.js';
import { InventoryService } from '../../dist/application/use-cases/inventory.service.js';
import { RoomState } from '../../dist/domain/stay-state-machine.js';
import { AvailabilityGuard } from '../../dist/infrastructure/persistence/typeorm/entities/availability-guard.entity.js';
import { RoomBlock } from '../../dist/infrastructure/persistence/typeorm/entities/room-block.entity.js';
import { RoomType } from '../../dist/infrastructure/persistence/typeorm/entities/room-type.entity.js';
import { Room } from '../../dist/infrastructure/persistence/typeorm/entities/room.entity.js';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import ormconfig from '../../dist/infrastructure/persistence/typeorm/ormconfig.js';
import { configureHttpApp } from '../../dist/interfaces/http/configure-http-app.js';
import { UpdateRoomTypeDto } from '../../dist/interfaces/http/inventory/room-type.dto.js';
import { UpdateRoomDto } from '../../dist/interfaces/http/inventory/room.dto.js';

// Uses the .env connection, but creates and drops only its own uniquely named database.
test('inventory API with real transactions, JWT and MySQL/MariaDB', { timeout: 60000 }, async (t) => {
  const database = `reservafacil_inventory_${randomUUID().replaceAll('-', '')}`;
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
    } finally {
      try {
        if (source.isInitialized) await source.destroy();
      } finally {
        try {
          if (created) await connection.query('DROP DATABASE ??', [database]);
        } finally {
          await connection.end();
        }
      }
    }
  });
  await connection.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [database]);
  created = true;
  await source.initialize();
  await source.runMigrations();
  await source.undoLastMigration();
  await source.runMigrations();
  const schemaDiff = await source.driver.createSchemaBuilder().log();
  assert.deepEqual(
    schemaDiff.upQueries.map(({ query }) => query),
    [],
  );

  process.env.DB_NAME = database;
  process.env.NODE_ENV = 'test';
  process.env.INVENTORY_TEST_WRITES = 'true';
  process.env.JWT_SECRET = randomBytes(48).toString('base64url');
  process.env.JWT_EXPIRES_IN = '1h';
  const { AppModule } = await import('../../dist/app.module.js');
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configureHttpApp(app);
  await app.listen(0, '127.0.0.1');
  const baseUrl = `${await app.getUrl()}/api/v1`;
  const users = source.getRepository(StaffUser);
  const passwordHash = await hash('inventory-test-password', 4);
  const admin = await users.save(users.create({ username: 'inventory-admin', passwordHash, role: 'administrador' }));
  const receptionist = await users.save(
    users.create({ username: 'inventory-reception', passwordHash, role: 'recepcionista' }),
  );

  const request = (method, path, token, body) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const login = async (username) => {
    const response = await request('POST', '/auth/login', undefined, { username, password: 'inventory-test-password' });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.expiresIn, 3600);
    return body.accessToken;
  };
  const adminToken = await login(admin.username);
  const receptionToken = await login(receptionist.username);
  const createType = async (name = 'Doble') => {
    const response = await request('POST', '/tipos-habitacion', adminToken, { name, maxCapacity: 4 });
    assert.equal(response.status, 201);
    const type = await response.json();
    assert.equal(response.headers.get('location'), `/api/v1/tipos-habitacion/${type.id}`);
    assert.equal(typeof type.id, 'string');
    return type;
  };
  const type = await createType();
  const roomInput = {
    number: '101',
    roomTypeId: type.id,
    capacity: 2,
    location: 'Planta 1',
    operationalState: RoomState.Ready,
  };
  const createdRoom = await request('POST', '/habitaciones', adminToken, roomInput);
  assert.equal(createdRoom.status, 201);
  const room = await createdRoom.json();
  assert.equal(createdRoom.headers.get('location'), `/api/v1/habitaciones/${room.id}`);

  await t.test('requires a valid token and a still-active account with the same role', async () => {
    for (const token of [undefined, 'invalid.jwt.token']) {
      const response = await request('GET', '/habitaciones', token);
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('www-authenticate'), 'Bearer');
      assert.match(response.headers.get('content-type'), /^application\/problem\+json\b/);
    }
    const jwt = app.get(JwtService);
    for (const token of [
      await jwt.signAsync({ sub: receptionist.id, role: 'administrador' }),
      await jwt.signAsync({ sub: receptionist.id, role: 'recepcionista' }, { expiresIn: -1 }),
    ]) {
      assert.equal((await request('GET', '/habitaciones', token)).status, 401);
    }
    await users.update(receptionist.id, { active: false });
    assert.equal((await request('GET', '/habitaciones', receptionToken)).status, 401);
    await users.update(receptionist.id, { active: true });
    assert.equal((await request('GET', '/habitaciones', receptionToken)).status, 200);
  });

  await t.test('enforces the administrator-only writes and allows inventory reads for reception', async () => {
    for (const path of [
      '/tipos-habitacion',
      `/tipos-habitacion/${type.id}`,
      '/habitaciones',
      `/habitaciones/${room.id}`,
    ]) {
      assert.equal((await request('GET', path, receptionToken)).status, 200);
    }
    for (const [method, path, body] of [
      ['POST', '/tipos-habitacion', { name: 'Prohibido', maxCapacity: 2 }],
      ['PATCH', `/tipos-habitacion/${type.id}`, { name: 'Prohibido' }],
      ['POST', `/tipos-habitacion/${type.id}/desactivar`],
      ['POST', '/habitaciones', { ...roomInput, number: '102' }],
      ['PATCH', `/habitaciones/${room.id}`, { capacity: 1 }],
      ['POST', `/habitaciones/${room.id}/desactivar`],
      ['POST', `/habitaciones/${room.id}/bloqueos`, { startsOn: '2027-01-01' }],
      ['PATCH', '/bloqueos/1', { startsOn: '2027-01-02' }],
      ['DELETE', '/bloqueos/1'],
    ]) {
      assert.equal((await request(method, path, receptionToken, body)).status, 403, `${method} ${path}`);
    }
    assert.equal((await source.getRepository(Room).findOneByOrFail({ id: room.id })).capacity, 2);
  });

  await t.test('validates DTOs, ids, initial states and unique room numbers without partial writes', async () => {
    for (const body of [
      { ...roomInput, number: 'null-capacity', capacity: null },
      { ...roomInput, number: 'zero-capacity', capacity: 0 },
      { ...roomInput, number: 'missing-state', operationalState: undefined },
      { ...roomInput, number: 'wrong-id', roomTypeId: 1 },
      { ...roomInput, number: 'extra-field', active: false },
    ]) {
      assert.equal((await request('POST', '/habitaciones', adminToken, body)).status, 400);
    }
    for (const operationalState of [RoomState.Occupied, RoomState.OutOfService]) {
      assert.equal(
        (
          await request('POST', '/habitaciones', adminToken, {
            ...roomInput,
            number: 'invalid-initial',
            operationalState,
          })
        ).status,
        422,
      );
    }
    assert.equal((await request('POST', '/habitaciones', adminToken, roomInput)).status, 409);
    assert.equal(
      (await request('POST', '/habitaciones', adminToken, { ...roomInput, number: 'large', capacity: 5 })).status,
      422,
    );
    assert.equal((await request('GET', '/habitaciones/18446744073709551616', adminToken)).status, 400);
    assert.equal((await request('GET', '/habitaciones/9999999', adminToken)).status, 404);
    assert.equal(
      (await request('PATCH', `/habitaciones/${room.id}`, adminToken, { operationalState: RoomState.Occupied })).status,
      400,
    );
    assert.equal((await request('PATCH', `/habitaciones/${room.id}`, adminToken, { capacity: null })).status, 400);
    assert.equal(await source.getRepository(Room).count(), 1);
    const updated = await request('PATCH', `/habitaciones/${room.id}`, adminToken, { description: 'Con balcon' });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).description, 'Con balcon');
  });

  await t.test('uses domain transitions and preserves the stored state on every rejected change', async () => {
    const rooms = source.getRepository(Room);
    for (const [initial, target] of [
      [RoomState.Ready, RoomState.Occupied],
      [RoomState.Occupied, RoomState.PendingCleaning],
      [RoomState.PendingCleaning, RoomState.Ready],
      [RoomState.Ready, RoomState.OutOfService],
      [RoomState.OutOfService, RoomState.PendingCleaning],
    ]) {
      await rooms.update(room.id, { operationalState: initial });
      for (const token of [adminToken, receptionToken]) {
        const response = await request('PATCH', `/habitaciones/${room.id}/estado-operativo`, token, {
          operationalState: target,
        });
        assert.equal(response.status, 409);
        assert.equal((await rooms.findOneByOrFail({ id: room.id })).operationalState, initial);
      }
    }
    await rooms.update(room.id, { operationalState: RoomState.Ready });
    for (const operationalState of [RoomState.PendingCleaning, RoomState.Cleaning, RoomState.Ready]) {
      const response = await request('PATCH', `/habitaciones/${room.id}/estado-operativo`, receptionToken, {
        operationalState,
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).operationalState, operationalState);
    }
  });

  await t.test('serializes concurrent transitions instead of validating against a stale state', async () => {
    await source.getRepository(Room).update(room.id, { operationalState: RoomState.PendingCleaning });
    const responses = await Promise.all(
      [adminToken, receptionToken].map((token) =>
        request('PATCH', `/habitaciones/${room.id}/estado-operativo`, token, { operationalState: RoomState.Cleaning }),
      ),
    );
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    assert.equal(
      (await source.getRepository(Room).findOneByOrFail({ id: room.id })).operationalState,
      RoomState.Cleaning,
    );
  });

  await t.test('paginates with bounded limits and collection-bound cursors', async () => {
    await createType('Suite');
    assert.equal((await request('GET', '/tipos-habitacion?limit=101', receptionToken)).status, 400);
    assert.equal((await request('GET', '/tipos-habitacion?limit=0', receptionToken)).status, 400);
    assert.equal((await request('GET', '/tipos-habitacion?cursor=garbage', receptionToken)).status, 400);
    const first = await (await request('GET', '/tipos-habitacion?limit=1', receptionToken)).json();
    assert.equal(first.items.length, 1);
    assert.equal(typeof first.nextCursor, 'string');
    const second = await (
      await request('GET', `/tipos-habitacion?limit=1&cursor=${first.nextCursor}`, receptionToken)
    ).json();
    assert.equal(second.items.length, 1);
    assert.notEqual(first.items[0].id, second.items[0].id);
    assert.equal(second.nextCursor, null);
    assert.equal((await request('GET', `/habitaciones?cursor=${first.nextCursor}`, receptionToken)).status, 400);
  });

  await t.test('keeps RF-065 reductions disabled without the explicit test opt-in', async () => {
    const gated = new InventoryService(app.get(INVENTORY_PORT), false, app.get(ChangeStayStateUseCase));
    const roomPatch = Object.assign(new UpdateRoomDto(), { description: 'Actualizacion ordinaria' });
    const typePatch = Object.assign(new UpdateRoomTypeDto(), { name: 'Doble renovada' });
    const updatedRoom = await gated.updateRoom(room.id, roomPatch);
    const updatedType = await gated.updateRoomType(type.id, typePatch);
    assert.equal(updatedRoom.active, true);
    assert.equal(updatedRoom.capacity, 2);
    assert.equal(updatedType.active, true);
    assert.equal(updatedType.maxCapacity, 4);
    for (const operation of [
      () => gated.updateRoom(room.id, { active: false }),
      () => gated.updateRoom(room.id, { capacity: 1 }),
      () => gated.updateRoomType(type.id, { active: false }),
      () => gated.updateRoomType(type.id, { maxCapacity: 3 }),
      () => gated.createBlock(room.id, { startsOn: '2027-01-01' }),
    ]) {
      await assert.rejects(operation, (error) => error.getStatus() === 409 && /RF-065/.test(error.message));
    }
    assert.equal((await source.getRepository(Room).findOneByOrFail({ id: room.id })).active, true);
    assert.equal((await source.getRepository(RoomType).findOneByOrFail({ id: type.id })).maxCapacity, 4);
    assert.equal(await source.getRepository(RoomBlock).count(), 0);
  });

  await t.test('creates, edits and releases dated/indefinite blocks without deleting their history', async () => {
    for (const body of [{ startsOn: '2027-02-30' }, { startsOn: '2027-01-01T12:00:00Z' }]) {
      assert.equal((await request('POST', `/habitaciones/${room.id}/bloqueos`, adminToken, body)).status, 400);
    }
    assert.equal(
      (
        await request('POST', `/habitaciones/${room.id}/bloqueos`, adminToken, {
          startsOn: '2027-01-02',
          endsOn: '2027-01-02',
        })
      ).status,
      422,
    );
    const response = await request('POST', `/habitaciones/${room.id}/bloqueos`, adminToken, { startsOn: '2027-01-02' });
    assert.equal(response.status, 201);
    const block = await response.json();
    assert.equal(block.endsOn, null);
    assert.equal(response.headers.get('location'), `/api/v1/bloqueos/${block.id}`);
    assert.equal((await request('GET', `/bloqueos/${block.id}`, receptionToken)).status, 200);
    assert.equal((await request('PATCH', `/bloqueos/${block.id}`, adminToken, { endsOn: '2027-01-03' })).status, 200);
    const released = await request('DELETE', `/bloqueos/${block.id}`, adminToken);
    assert.equal(released.status, 204);
    assert.equal(await released.text(), '');
    assert.ok(released.headers.get('x-request-id'));
    const stored = await source.getRepository(RoomBlock).findOneByOrFail({ id: block.id });
    assert.equal(stored.startsOn, '2027-01-02');
    assert.equal(stored.endsOn, '2027-01-03');
    assert.ok(stored.releasedAt instanceof Date);
    assert.equal((await request('PATCH', `/bloqueos/${block.id}`, adminToken, { endsOn: null })).status, 409);
  });

  await t.test('allows overlapping blocks and releases them independently', async () => {
    const path = `/habitaciones/${room.id}/bloqueos`;
    const body = { startsOn: '2027-03-01', endsOn: '2027-03-05' };
    const first = await request('POST', path, adminToken, body);
    const second = await request('POST', path, adminToken, body);
    assert.deepEqual([first.status, second.status], [201, 201]);
    const [firstBlock, secondBlock] = [await first.json(), await second.json()];
    assert.equal((await request('DELETE', `/bloqueos/${firstBlock.id}`, adminToken)).status, 204);
    const remaining = await (await request('GET', `/bloqueos/${secondBlock.id}`, adminToken)).json();
    assert.equal(remaining.releasedAt, null);
  });

  await t.test('deactivation preserves records and prevents registering rooms under an inactive type', async () => {
    assert.equal((await request('POST', `/habitaciones/${room.id}/desactivar`, adminToken)).status, 200);
    assert.equal((await source.getRepository(Room).findOneByOrFail({ id: room.id })).active, false);
    const changeState = await request('PATCH', `/habitaciones/${room.id}/estado-operativo`, receptionToken, {
      operationalState: RoomState.Ready,
    });
    assert.equal(changeState.status, 409);
    assert.equal((await request('PATCH', `/habitaciones/${room.id}`, adminToken, { active: true })).status, 200);
    assert.equal((await request('POST', `/tipos-habitacion/${type.id}/desactivar`, adminToken)).status, 409);
    assert.equal((await source.getRepository(RoomType).findOneByOrFail({ id: type.id })).active, true);
    assert.equal((await request('POST', `/habitaciones/${room.id}/desactivar`, adminToken)).status, 200);
    assert.equal((await request('POST', `/tipos-habitacion/${type.id}/desactivar`, adminToken)).status, 200);
    assert.equal(
      (await request('POST', '/habitaciones', adminToken, { ...roomInput, number: 'inactive-type' })).status,
      409,
    );
    assert.equal((await request('PATCH', `/tipos-habitacion/${type.id}`, adminToken, { active: true })).status, 200);
    assert.equal((await request('PATCH', `/habitaciones/${room.id}`, adminToken, { active: true })).status, 200);
    assert.equal((await request('PATCH', `/tipos-habitacion/${type.id}`, adminToken, { maxCapacity: 1 })).status, 422);
  });

  await t.test('enforces database constraints and fails closed if the inventory guard is missing', async () => {
    await assert.rejects(source.getRepository(RoomType).delete(type.id));
    await assert.rejects(source.getRepository(Room).update(room.id, { capacity: 0 }));
    await assert.rejects(source.getRepository(RoomType).update(type.id, { maxCapacity: 0 }));
    await assert.rejects(
      source.getRepository(RoomBlock).insert({ roomId: room.id, startsOn: '2027-01-02', endsOn: '2027-01-01' }),
    );
    await source.getRepository(AvailabilityGuard).delete('1');
    const response = await request('PATCH', `/habitaciones/${room.id}/estado-operativo`, receptionToken, {
      operationalState: RoomState.Ready,
    });
    assert.equal(response.status, 500);
    assert.equal(
      (await source.getRepository(Room).findOneByOrFail({ id: room.id })).operationalState,
      RoomState.Cleaning,
    );
    await source.getRepository(AvailabilityGuard).insert({ id: '1' });
  });
});
