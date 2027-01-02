import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModulesContainer } from '@nestjs/core';
import { AuditEvent } from '../../dist/infrastructure/persistence/typeorm/entities/audit-event.entity.js';
import { Room } from '../../dist/infrastructure/persistence/typeorm/entities/room.entity.js';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import { HotelCalendarAdapter } from '../../dist/infrastructure/adapters/time/hotel-calendar.adapter.js';
import { AUDITED } from '../../dist/infrastructure/audit/audited.decorator.js';
import { startTestApi } from './support/test-api.mjs';

const GET = 0;

test('functional audit (task 15)', { timeout: 60000 }, async (t) => {
  let clock = { date: '2090-05-01', time: '10:00' };
  t.mock.method(HotelCalendarAdapter.prototype, 'now', () => clock);
  const { app, source, request, admin, reception } = await startTestApi(t, 'audit');
  const events = source.getRepository(AuditEvent);
  const rooms = source.getRepository(Room);
  const users = source.getRepository(StaffUser);
  const accounts = {
    admin: (await users.findOneByOrFail({ username: 'administrador' })).id,
    reception: (await users.findOneByOrFail({ username: 'recepcionista' })).id,
  };
  const guest = { fullName: 'Zenobia Quimi', identityDocument: '0912345678', email: 'zenobia@example.com' };

  /** Runs one request and returns its response with the events that it has recorded. */
  const audited = async (method, path, token, body) => {
    const last = (await events.find({ order: { id: 'DESC' }, take: 1 }))[0]?.id ?? '0';
    const response = await request(method, path, token, body);
    const all = await events.find({ order: { id: 'ASC' } });
    return { response, recorded: all.filter(({ id }) => BigInt(id) > BigInt(last)) };
  };
  const brief = (recorded) => recorded.map((e) => [e.action, e.outcome, e.accountId, e.resourceType, e.resourceId]);
  /** Checks the status and the exact events of a request made by an account. */
  const expectEvents = async (method, path, token, body, status, expected) => {
    const { response, recorded } = await audited(method, path, token, body);
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(response.body)}`);
    const account = token === admin ? accounts.admin : accounts.reception;
    const entries = typeof expected === 'function' ? expected(response.body) : expected;
    assert.deepEqual(
      brief(recorded),
      entries.map(([action, type, id, outcome = 'exitoso']) => [action, outcome, account, type, id]),
      `${method} ${path}`,
    );
    for (const event of recorded) {
      assert.equal(event.requestId, response.headers.get('x-request-id'));
      assert.ok(Math.abs(Date.now() - event.occurredAt.getTime()) < 30000);
    }
    return { ...response, recorded };
  };
  const createdOf = (action, type) => (body) => [[action, type, body.id]];

  const type = (
    await expectEvents('POST', '/tipos-habitacion', admin, { name: 'Doble', maxCapacity: 2 }, 201, (body) => [
      ['crear_tipo_habitacion', 'tipo_habitacion', body.id],
    ])
  ).body;
  const newRoom = async (number) =>
    (
      await expectEvents(
        'POST',
        '/habitaciones',
        admin,
        {
          number,
          roomTypeId: type.id,
          capacity: 2,
          location: 'Planta 1',
          operationalState: 'lista_para_ocupar',
        },
        201,
        createdOf('crear_habitacion', 'habitacion'),
      )
    ).body;
  const room = await newRoom('101');
  const range = { roomTypeId: type.id, startsOn: '2090-05-01', endsOn: '2090-05-31', amountUsd: '100' };
  const rates = await expectEvents('POST', '/tarifas/rango', admin, range, 201, [['crear_tarifa', 'tarifa', null]]);
  assert.equal(rates.recorded[0].recordCount, 30);
  const replaced = await expectEvents(
    'POST',
    '/tarifas/rango',
    admin,
    { ...range, startsOn: '2090-05-29', endsOn: '2090-06-02', reemplazar: true },
    201,
    [
      ['crear_tarifa', 'tarifa', null],
      ['modificar_tarifa', 'tarifa', null],
    ],
  );
  assert.deepEqual(
    replaced.recorded.map(({ recordCount }) => recordCount),
    [2, 2],
  );

  const stay = (arrival, departure, extra = {}) => ({
    roomId: room.id,
    arrival: `2090-05-${arrival}`,
    departure: `2090-05-${departure}`,
    guests: 2,
    guest,
    ...extra,
  });
  const reserve = async (arrival, departure, extra) =>
    (
      await expectEvents(
        'POST',
        '/reservas',
        reception,
        stay(arrival, departure, extra),
        201,
        createdOf('crear_reserva', 'reserva'),
      )
    ).body;
  const wait = async (arrival, departure, extra) => {
    const { response, recorded } = await audited('POST', '/reservas', reception, stay(arrival, departure, extra));
    assert.equal(response.body.resultado, 'solicitud_en_espera', JSON.stringify(response.body));
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].action, 'crear_solicitud_en_espera');
    assert.equal(recorded[0].resourceType, 'solicitud_en_espera');
    return recorded[0].resourceId;
  };

  await t.test('every operation that writes declares its event', () => {
    const missing = [];
    let writes = 0;
    for (const { controllers } of app.get(ModulesContainer).values()) {
      for (const { metatype } of controllers.values()) {
        for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
          const handler = metatype.prototype[name];
          const method = Reflect.getMetadata('method', handler);
          if (method === undefined || method === GET) continue;
          writes += 1;
          const definition = Reflect.getMetadata(AUDITED, handler);
          if (name === 'search' && definition?.query) continue; // A reading with a body (RF-077).
          if (definition === undefined || definition.query) missing.push(`${metatype.name}.${name}`);
        }
      }
    }
    assert.ok(writes > 25, `${writes} operations found`);
    // The use case records it, because it happens before there is an account in the request.
    assert.deepEqual(missing, ['AuthController.login']);
  });

  await t.test('CA-055: creating, modifying and cancelling reservations, and what comes out of each', async () => {
    const { id } = await reserve('02', '04', { roomId: undefined, roomTypeId: type.id });
    const path = `/reservas/${id}`;
    const modified = await expectEvents('PATCH', path, reception, { departure: '2090-05-05' }, 200, [
      ['modificar_reserva', 'reserva', id],
    ]);
    assert.equal(modified.recorded[0].fields, 'departure');
    const other = await newRoom('102');
    await expectEvents('PUT', `${path}/habitacion`, reception, { roomId: other.id }, 200, [
      ['asignar_habitacion', 'reserva', id],
    ]);
    const contact = { email: 'otra@example.com', phone: '0991234567' };
    const corrected = await expectEvents('PATCH', `${path}/huesped`, reception, contact, 200, [
      ['corregir_huesped', 'reserva', id],
    ]);
    assert.equal(corrected.recorded[0].fields, 'email,phone');
    await expectEvents('POST', `${path}/cancelar`, admin, { reason: 'Motivo privado' }, 200, [
      ['cancelar_reserva', 'reserva', id],
    ]);
    // Leaves a single room, so that the next scenarios run out of availability.
    await expectEvents('POST', `/habitaciones/${other.id}/desactivar`, admin, undefined, 200, [
      ['desactivar_habitacion', 'habitacion', other.id],
    ]);
  });

  await t.test('change requests and the waiting list record each effect', async () => {
    const first = await reserve('06', '08');
    const blocker = await reserve('08', '10');
    const longer = { departure: '2090-05-09' };
    const request1 = (
      await expectEvents('PATCH', `/reservas/${first.id}`, reception, longer, 201, [
        ['solicitar_cambio', 'reserva', first.id],
      ])
    ).headers
      .get('location')
      .split('/')
      .at(-1);
    await expectEvents('POST', `/solicitudes-de-cambio/${request1}/rechazar`, admin, undefined, 200, [
      ['rechazar_cambio', 'solicitud_de_cambio', request1],
    ]);

    const again = await audited('PATCH', `/reservas/${first.id}`, reception, longer);
    const request2 = again.response.headers.get('location').split('/').at(-1);
    await expectEvents('POST', `/solicitudes-de-cambio/${request2}/aprobar`, admin, undefined, 409, [
      ['aprobar_cambio', 'solicitud_de_cambio', request2, 'rechazado'],
    ]);
    const approved = await audited('POST', `/solicitudes-de-cambio/${request2}/aprobar`, admin, {
      cancelarSinDisponibilidad: true,
    });
    assert.equal(approved.response.status, 200, JSON.stringify(approved.response.body));
    const waiting = approved.recorded.at(-1).resourceId;
    assert.deepEqual(brief(approved.recorded), [
      ['aprobar_cambio', 'exitoso', accounts.admin, 'solicitud_de_cambio', request2],
      ['cancelar_reserva', 'exitoso', accounts.admin, 'reserva', first.id],
      ['crear_solicitud_en_espera', 'exitoso', accounts.admin, 'solicitud_en_espera', waiting],
    ]);

    const confirm = `/solicitudes-en-espera/${waiting}/confirmar`;
    await expectEvents('POST', confirm, reception, undefined, 409, [
      ['confirmar_solicitud_en_espera', 'solicitud_en_espera', waiting, 'rechazado'],
    ]);
    await request('POST', `/reservas/${blocker.id}/cancelar`, admin, {});
    await expectEvents('POST', confirm, reception, undefined, 201, (body) => [
      ['confirmar_solicitud_en_espera', 'solicitud_en_espera', waiting],
      ['crear_reserva', 'reserva', body.id],
    ]);
    const second = await wait('06', '08');
    await expectEvents('POST', `/solicitudes-en-espera/${second}/retirar`, reception, undefined, 200, [
      ['retirar_solicitud_en_espera', 'solicitud_en_espera', second],
    ]);
  });

  await t.test('CA-056 and CA-057: check-in, check-out, no-shows, payments and refunds', async () => {
    const { id } = await reserve('12', '13');
    const path = `/reservas/${id}`;
    const payment = { type: 'pago_parcial', amountUsd: '50', method: 'efectivo' };
    await expectEvents('POST', `${path}/movimientos`, reception, payment, 201, [['registrar_pago', 'reserva', id]]);
    const refund = { ...payment, type: 'reembolso', amountUsd: '10', reason: 'Motivo privado' };
    await expectEvents('POST', `${path}/movimientos`, admin, refund, 201, [['registrar_reembolso', 'reserva', id]]);
    clock = { date: '2090-05-12', time: '16:00' };
    await expectEvents('POST', `${path}/check-in`, reception, {}, 200, [['registrar_check_in', 'reserva', id]]);
    clock = { date: '2090-05-13', time: '10:00' };
    await expectEvents('POST', `${path}/check-out`, reception, { operationalState: 'pendiente_de_limpieza' }, 200, [
      ['registrar_check_out', 'reserva', id],
    ]);
    const absent = await reserve('13', '14');
    clock = { date: '2090-05-13', time: '23:00' };
    await expectEvents('POST', `/reservas/${absent.id}/confirmar-ausencia`, reception, undefined, 200, [
      ['confirmar_ausencia', 'reserva', absent.id],
    ]);
    clock = { date: '2090-05-14', time: '10:00' };
  });

  await t.test('CA-058: rooms, types, blocks, rates and charges', async () => {
    const path = `/habitaciones/${room.id}`;
    const resource = ['habitacion', room.id];
    await expectEvents('PATCH', path, admin, { location: 'Planta 2' }, 200, [['modificar_habitacion', ...resource]]);
    for (const operationalState of ['en_limpieza', 'lista_para_ocupar']) {
      await expectEvents('PATCH', `${path}/estado-operativo`, reception, { operationalState }, 200, [
        ['cambiar_estado_habitacion', ...resource],
      ]);
    }
    const dates = { startsOn: '2090-05-28', endsOn: '2090-05-29' };
    const block = await expectEvents(
      'POST',
      `${path}/bloqueos`,
      admin,
      dates,
      201,
      createdOf('crear_bloqueo', 'bloqueo'),
    );
    const blockPath = `/bloqueos/${block.body.id}`;
    await expectEvents('PATCH', blockPath, admin, { endsOn: '2090-05-30' }, 200, [
      ['modificar_bloqueo', 'bloqueo', block.body.id],
    ]);
    await expectEvents('DELETE', blockPath, admin, undefined, 204, [['liberar_bloqueo', 'bloqueo', block.body.id]]);

    const spare = await request('POST', '/tipos-habitacion', admin, { name: 'Suite', maxCapacity: 2 });
    const typePath = `/tipos-habitacion/${spare.body.id}`;
    await expectEvents('PATCH', typePath, admin, { name: 'Suite real' }, 200, [
      ['modificar_tipo_habitacion', 'tipo_habitacion', spare.body.id],
    ]);
    const night = { roomTypeId: type.id, night: '2090-07-01', amountUsd: '90' };
    const rate = await expectEvents('POST', '/tarifas', admin, night, 201, createdOf('crear_tarifa', 'tarifa'));
    await expectEvents('PATCH', `/tarifas/${rate.body.id}`, admin, { amountUsd: '95' }, 200, [
      ['modificar_tarifa', 'tarifa', rate.body.id],
    ]);
    const charge = { kind: 'cargo', name: 'Cargo', mode: 'fijo_por_noche', value: '1', appliesToCharges: false };
    const rule = await expectEvents(
      'POST',
      '/impuestos-y-cargos',
      admin,
      charge,
      201,
      createdOf('crear_impuesto_o_cargo', 'impuesto_o_cargo'),
    );
    const disabled = await expectEvents('PATCH', `/impuestos-y-cargos/${rule.body.id}`, admin, { active: false }, 200, [
      ['modificar_impuesto_o_cargo', 'impuesto_o_cargo', rule.body.id],
    ]);
    assert.equal(disabled.recorded[0].fields, 'active');
    await expectEvents('POST', `${typePath}/desactivar`, admin, undefined, 200, [
      ['desactivar_tipo_habitacion', 'tipo_habitacion', spare.body.id],
    ]);
  });

  await t.test('CA-059: accounts and their permissions, without the password', async () => {
    const account = { username: 'nueva', password: 'secret-password-1', role: 'recepcionista' };
    const { id } = (await expectEvents('POST', '/usuarios', admin, account, 201, createdOf('crear_usuario', 'usuario')))
      .body;
    const changes = { role: 'administrador', password: 'secret-password-2' };
    const updated = await expectEvents('PATCH', `/usuarios/${id}`, admin, changes, 200, [
      ['modificar_usuario', 'usuario', id],
    ]);
    assert.equal(updated.recorded[0].fields, 'role,password');
    await expectEvents('POST', `/usuarios/${id}/desactivar`, admin, undefined, 204, [
      ['desactivar_usuario', 'usuario', id],
    ]);
  });

  await t.test('CA-060: successful and failed access, without what was typed for an unknown account', async () => {
    const login = async (username, password) => {
      const { response, recorded } = await audited('POST', '/auth/login', null, { username, password });
      assert.equal(recorded.length, 1);
      assert.equal(recorded[0].requestId, response.headers.get('x-request-id'));
      return [response.status, ...brief(recorded)[0].slice(0, 3)];
    };
    const id = accounts.admin;
    assert.deepEqual(await login('administrador', 'integration-password'), [200, 'iniciar_sesion', 'exitoso', id]);
    assert.deepEqual(await login('administrador', 'typed-wrong'), [400, 'iniciar_sesion', 'fallido', id]);
    assert.deepEqual(await login('typed-name', 'typed-wrong'), [400, 'iniciar_sesion', 'fallido', null]);
  });

  await t.test('CA-061: reading guest data, and only guest data', async () => {
    const { id } = await reserve('15', '16');
    await expectEvents('GET', `/reservas/${id}`, reception, undefined, 200, [['consultar_huesped', 'reserva', id]]);
    const list = await expectEvents('GET', '/reservas?limit=2', admin, undefined, 200, [
      ['listar_huespedes', 'reserva', null],
    ]);
    assert.equal(list.body.items.length, 2);
    assert.equal(list.recorded[0].recordCount, 2);
    const search = await expectEvents('POST', '/reservas/busquedas', reception, { text: 'zenobia', limit: 1 }, 200, [
      ['listar_huespedes', 'reserva', null],
    ]);
    assert.equal(search.recorded[0].recordCount, 1);
    assert.doesNotMatch(JSON.stringify(search.recorded), /zenobia/i);
    const waiting = await wait('15', '16');
    await expectEvents('GET', `/solicitudes-en-espera/${waiting}`, reception, undefined, 200, [
      ['consultar_huesped', 'solicitud_en_espera', waiting],
    ]);
    await expectEvents('GET', '/solicitudes-en-espera', reception, undefined, 200, [
      ['listar_huespedes', 'solicitud_en_espera', null],
    ]);

    await request('PATCH', `/reservas/${id}`, reception, { arrival: '2090-05-16', departure: '2090-05-17' });
    for (const path of [
      `/reservas/${id}/importes`,
      `/reservas/${id}/movimientos`,
      '/solicitudes-de-cambio',
      '/solicitudes-de-cambio/1',
      '/avisos',
      '/habitaciones',
      `/habitaciones/${room.id}`,
      `/tarifas?roomTypeId=${type.id}`,
      `/usuarios/${accounts.admin}`,
      '/usuarios',
      '/bloqueos',
      '/disponibilidad?arrival=2090-05-20&departure=2090-05-21&guests=1',
    ]) {
      const { response, recorded } = await audited('GET', path, admin);
      assert.equal(response.status, 200, `${path}: ${JSON.stringify(response.body)}`);
      assert.deepEqual(recorded, [], path);
      for (const value of Object.values(guest)) assert.ok(!JSON.stringify(response.body).includes(value), path);
    }
  });

  await t.test('records rejected attempts, but not malformed or anonymous requests', async () => {
    const rejected = (action, type, id) => [[action, type, id, 'rechazado']];
    const { id } = await reserve('18', '20');
    await expectEvents('POST', `/reservas/${id}/cancelar`, reception, { reason: 'x' }, 403, [
      ...rejected('cancelar_reserva', 'reserva', id),
    ]);
    const refund = { type: 'reembolso', amountUsd: '10', method: 'efectivo', reason: 'x' };
    await expectEvents('POST', `/reservas/${id}/movimientos`, reception, refund, 403, [
      ...rejected('registrar_reembolso', 'reserva', id),
    ]);
    await expectEvents('POST', `/reservas/${id}/movimientos`, admin, refund, 409, [
      ...rejected('registrar_reembolso', 'reserva', id),
    ]);
    await expectEvents('GET', '/reservas/999999', reception, undefined, 404, [
      ...rejected('consultar_huesped', 'reserva', '999999'),
    ]);
    await expectEvents('POST', '/reservas', reception, stay('01', '02'), 422, [
      ...rejected('crear_reserva', 'reserva', null),
    ]);
    // Denied before the validation: what was sent must not reach the audit.
    const denied = await expectEvents('PATCH', '/usuarios/abc', reception, { 'typed-field': 1 }, 403, [
      ...rejected('modificar_usuario', 'usuario', null),
    ]);
    assert.equal(denied.recorded[0].fields, null);

    for (const [method, path, token, body, status] of [
      ['POST', '/reservas', reception, { guests: 'x' }, 400],
      ['PATCH', `/reservas/${id}`, reception, { 'typed-field': 1 }, 400],
      ['GET', `/reservas/${id}`, null, undefined, 401],
      ['POST', `/reservas/${id}/cancelar`, 'invalid-token', {}, 401],
    ]) {
      const { response, recorded } = await audited(method, path, token, body);
      assert.equal(response.status, status, path);
      assert.deepEqual(recorded, [], path);
    }
  });

  await t.test('a change, an access or a reading that cannot be recorded does not happen', async () => {
    const { id } = await reserve('21', '22');
    const before = {
      room: await rooms.findOneByOrFail({ id: room.id }),
      users: await users.count(),
      rates: (await request('GET', `/tarifas?roomTypeId=${type.id}&from=2090-05-20`, admin)).body,
      rules: (await request('GET', '/impuestos-y-cargos', admin)).body,
      events: await events.count(),
    };
    await source.query(
      `CREATE TRIGGER audit_down BEFORE INSERT ON audit_event FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'down'`,
    );
    try {
      const rateId = before.rates.items[0].id;
      const ruleId = before.rules.items[0].id;
      const account = { username: 'otra', password: 'secret-password-1', role: 'recepcionista' };
      const charge = { kind: 'cargo', name: 'Nuevo', mode: 'fijo_por_noche', value: '1', appliesToCharges: false };
      for (const [method, path, body] of [
        ['PATCH', `/habitaciones/${room.id}`, { location: 'Otra' }],
        ['POST', `/reservas/${id}/cancelar`, {}],
        ['POST', '/usuarios', account],
        ['PATCH', `/usuarios/${accounts.reception}`, { role: 'administrador' }],
        ['POST', '/tarifas', { roomTypeId: type.id, night: '2090-08-01', amountUsd: '90' }],
        ['PATCH', `/tarifas/${rateId}`, { amountUsd: '1' }],
        ['POST', '/impuestos-y-cargos', charge],
        ['PATCH', `/impuestos-y-cargos/${ruleId}`, { value: '2' }],
        ['GET', `/reservas/${id}`],
        ['POST', '/auth/login', { username: 'administrador', password: 'integration-password' }],
      ]) {
        const response = await request(method, path, admin, body);
        assert.equal(response.status, 500, `${method} ${path}`);
        assert.ok(!JSON.stringify(response.body).includes(guest.fullName), path);
      }
      // A rejection changes nothing, so the client still gets its real answer.
      assert.equal((await request('POST', `/reservas/${id}/cancelar`, reception, {})).status, 403);
      assert.equal((await request('GET', '/reservas/999999', reception)).status, 404);
    } finally {
      await source.query('DROP TRIGGER audit_down');
    }
    assert.deepEqual(
      {
        room: await rooms.findOneByOrFail({ id: room.id }),
        users: await users.count(),
        rates: (await request('GET', `/tarifas?roomTypeId=${type.id}&from=2090-05-20`, admin)).body,
        rules: (await request('GET', '/impuestos-y-cargos', admin)).body,
        events: await events.count(),
      },
      before,
    );
    assert.equal((await users.findOneByOrFail({ id: accounts.reception })).role, 'recepcionista');
    assert.equal((await request('GET', `/reservas/${id}`, admin)).body.status, 'confirmada');
  });

  await t.test('CA-062 and CA-086: an administrator reads, filters and pages the events', async () => {
    const read = async (query = '') => {
      const { response, recorded } = await audited('GET', `/auditoria/eventos${query}`, admin);
      assert.equal(response.status, 200, `${query}: ${JSON.stringify(response.body)}`);
      assert.deepEqual(recorded, [], 'reading the audit is not an event');
      return response.body;
    };
    const { id } = await reserve('24', '25');
    const [event] = (await read(`?resourceType=reserva&resourceId=${id}`)).items;
    assert.deepEqual(event, {
      id: event.id,
      occurredAt: event.occurredAt,
      action: 'crear_reserva',
      outcome: 'exitoso',
      accountId: accounts.reception,
      resourceType: 'reserva',
      resourceId: id,
      recordCount: null,
      fields: [],
      requestId: event.requestId,
    });
    assert.match(event.occurredAt, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);

    const all = [];
    let cursor = '';
    do {
      const page = await read(`?limit=50${cursor}`);
      all.push(...page.items);
      cursor = page.nextCursor ? `&cursor=${page.nextCursor}` : '';
    } while (cursor);
    assert.equal(all.length, await events.count());
    assert.deepEqual(
      all.map((item) => item.id),
      all.map((item) => item.id).sort((a, b) => Number(b) - Number(a)),
    );
    for (const [query, matches] of [
      ['action=crear_reserva', (item) => item.action === 'crear_reserva'],
      ['outcome=fallido', (item) => item.outcome === 'fallido'],
      [`accountId=${accounts.admin}&outcome=exitoso`, (i) => i.accountId === accounts.admin && i.outcome === 'exitoso'],
      ['resourceType=bloqueo', (item) => item.resourceType === 'bloqueo'],
    ]) {
      const expected = all.filter(matches).slice(0, 50);
      assert.ok(expected.length > 0, query);
      assert.deepEqual((await read(`?limit=50&${query}`)).items, expected, query);
    }

    const text = JSON.stringify(all);
    for (const secret of [
      ...Object.values(guest),
      'otra@example.com',
      '0991234567',
      'Motivo privado',
      'typed-',
      'secret-password',
      'integration-password',
      'eyJ',
    ]) {
      assert.ok(!text.includes(secret), secret);
    }

    // 23:59:59.999 in Guayaquil is already the following day in UTC.
    await events.insert(
      ['2031-03-10T04:59:59.999Z', '2031-03-10T05:00:00Z', '2031-03-11T04:59:59.999Z', '2031-03-11T05:00:00Z'].map(
        (instant) => ({ ...event, id: undefined, fields: null, occurredAt: new Date(instant) }),
      ),
    );
    assert.deepEqual(
      (await read('?from=2031-03-10&to=2031-03-11')).items.map((item) => item.occurredAt),
      ['2031-03-11T04:59:59.999Z', '2031-03-10T05:00:00.000Z'],
    );
    const { nextCursor } = await read('?limit=1&action=crear_reserva');
    for (const query of [
      'action=x',
      'outcome=x',
      'accountId=x',
      'resourceType=x',
      'from=2031-02-30',
      'limit=0',
      'otro=1',
      `action=iniciar_sesion&cursor=${nextCursor}`,
    ]) {
      assert.equal((await request('GET', `/auditoria/eventos?${query}`, admin)).status, 400, query);
    }
  });

  await t.test('CA-087 and CA-088: a receptionist cannot read it and nobody can change it', async () => {
    const denied = await request('GET', '/auditoria/eventos', reception);
    assert.equal(denied.status, 403);
    assert.equal(denied.body.items, undefined);
    assert.equal((await request('GET', '/auditoria/eventos')).status, 401);
    const before = await events.find({ order: { id: 'ASC' } });
    for (const token of [admin, reception]) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        for (const path of ['/auditoria/eventos', `/auditoria/eventos/${before[0].id}`]) {
          assert.equal((await request(method, path, token, { action: 'x' })).status, 404, `${method} ${path}`);
        }
      }
    }
    assert.deepEqual(await events.find({ order: { id: 'ASC' } }), before);
  });
});
