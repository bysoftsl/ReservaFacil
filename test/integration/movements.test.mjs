import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PaymentMovement } from '../../dist/infrastructure/persistence/typeorm/entities/payment-movement.entity.js';
import { Reservation } from '../../dist/infrastructure/persistence/typeorm/entities/reservation.entity.js';
import { Room } from '../../dist/infrastructure/persistence/typeorm/entities/room.entity.js';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import { startTestApi } from './support/test-api.mjs';

test('payments and refunds (task 14)', { timeout: 60000 }, async (t) => {
  const { source, request, admin, reception } = await startTestApi(t, 'movements');
  const movements = source.getRepository(PaymentMovement);
  const reservations = source.getRepository(Reservation);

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
    endsOn: '2090-06-30',
    amountUsd: '100',
  });
  let day = 0;
  /** Each scenario uses its own two nights: 200 USD. */
  const reserve = async () => {
    day += 2;
    const date = (offset) => `2090-05-${String(day + offset).padStart(2, '0')}`;
    return created('/reservas', {
      roomId: room.id,
      arrival: date(0),
      departure: date(2),
      guests: 2,
      guest: { fullName: 'Ana Vera', identityDocument: '0912345678' },
    });
  };
  const register = (id, body, token = reception) =>
    request('POST', `/reservas/${id}/movimientos`, token, { method: 'efectivo', ...body });
  const pay = async (id, movementType, amountUsd) => {
    const response = await register(id, { type: movementType, amountUsd });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response;
  };
  const refund = (id, amountUsd, token = admin) =>
    register(id, { type: 'reembolso', amountUsd, reason: 'Acuerdo con el huésped' }, token);
  const list = async (id, query = '') => {
    const response = await request('GET', `/reservas/${id}/movimientos${query}`, reception);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const balance = async (id) => {
    const { saldo } = await list(id);
    return [saldo.paidUsd, saldo.refundedUsd, saldo.netPaidUsd, saldo.pendingUsd, saldo.creditUsd];
  };

  await t.test('CA-050 to CA-052, CA-054: registers payments and shows them with the balance', async () => {
    const { id } = await reserve();
    const recorder = await source.getRepository(StaffUser).findOneByOrFail({ username: 'recepcionista' });
    const response = await register(id, {
      type: 'anticipo',
      amountUsd: '50.5',
      method: 'transferencia',
      reference: 'TRX-0042',
    });
    assert.equal(response.status, 201);
    const { saldo, ...deposit } = response.body;
    assert.equal(response.headers.get('location'), `/api/v1/reservas/${id}/movimientos/${deposit.id}`);
    assert.ok(Math.abs(Date.now() - Date.parse(deposit.recordedAt)) < 30000);
    assert.deepEqual(deposit, {
      id: deposit.id,
      reservationId: id,
      type: 'anticipo',
      amountUsd: '50.50',
      method: 'transferencia',
      reference: 'TRX-0042',
      reason: null,
      recordedBy: recorder.id,
      recordedAt: deposit.recordedAt,
      currency: 'USD',
    });
    assert.deepEqual(saldo, {
      totalUsd: '200.00',
      paidUsd: '50.50',
      refundedUsd: '0.00',
      netPaidUsd: '50.50',
      pendingUsd: '149.50',
      creditUsd: '0.00',
      currency: 'USD',
    });
    await pay(id, 'pago_parcial', '49.50');
    await pay(id, 'pago_completo', '100');

    const all = await list(id);
    assert.deepEqual(
      all.items.map((item) => [item.type, item.amountUsd]),
      [
        ['anticipo', '50.50'],
        ['pago_parcial', '49.50'],
        ['pago_completo', '100.00'],
      ],
    );
    assert.equal(all.saldo.pendingUsd, '0.00');
    assert.deepEqual((await request('GET', `/reservas/${id}/movimientos/${deposit.id}`, admin)).body, deposit);
    const first = await list(id, '?limit=2');
    assert.equal(first.items.length, 2);
    assert.equal(first.saldo.paidUsd, '200.00');
    assert.deepEqual((await list(id, `?limit=2&cursor=${first.nextCursor}`)).items, [all.items[2]]);

    const other = await reserve();
    assert.deepEqual((await list(other.id)).items, []);
    assert.equal((await request('GET', `/reservas/${other.id}/movimientos/${deposit.id}`, admin)).status, 404);
  });

  await t.test('PA-008: rejects overpayments and wrong full payments without writing', async () => {
    const { id } = await reserve();
    await pay(id, 'anticipo', '80');
    const before = await list(id);
    for (const [movementType, amountUsd] of [
      ['anticipo', '120.01'],
      ['pago_parcial', '120.01'],
      ['pago_completo', '119.99'],
      ['pago_completo', '200'],
    ]) {
      assert.equal((await register(id, { type: movementType, amountUsd })).status, 409, `${movementType} ${amountUsd}`);
    }
    assert.deepEqual(await list(id), before);
  });

  await t.test('CA-053, CA-085: only an administrator registers refunds, up to what was paid', async () => {
    const { id } = await reserve();
    await pay(id, 'pago_completo', '200');
    assert.equal((await refund(id, '10', reception)).status, 403);
    assert.equal((await refund(id, '200.01')).status, 409);
    assert.equal((await register(id, { type: 'reembolso', amountUsd: '10' }, admin)).status, 422);
    assert.equal((await list(id)).items.length, 1);
    const response = await refund(id, '30');
    assert.equal(response.status, 201);
    assert.equal(response.body.reason, 'Acuerdo con el huésped');
    assert.deepEqual(await balance(id), ['200.00', '30.00', '170.00', '30.00', '0.00']);
    assert.equal((await refund(id, '170.01')).status, 409);
  });

  await t.test('a cancelled reservation takes no payments, but what was paid can be refunded', async () => {
    const { id } = await reserve();
    await pay(id, 'anticipo', '80');
    assert.equal((await request('POST', `/reservas/${id}/cancelar`, admin, {})).status, 200);
    assert.deepEqual(await balance(id), ['80.00', '0.00', '80.00', '0.00', '0.00']);
    assert.equal((await register(id, { type: 'pago_parcial', amountUsd: '1' })).status, 409);
    assert.equal((await refund(id, '80')).status, 201);
    assert.deepEqual(await balance(id), ['80.00', '80.00', '0.00', '0.00', '0.00']);
  });

  await t.test('a lower total leaves a credit, without an automatic refund', async () => {
    const { id, arrival } = await reserve();
    await pay(id, 'pago_completo', '200');
    const departure = new Date(Date.parse(arrival) + 86_400_000).toISOString().slice(0, 10);
    const change = await request('PATCH', `/reservas/${id}`, reception, { departure });
    assert.equal(change.body.reserva.totalUsd, '100.00');
    assert.deepEqual(await balance(id), ['200.00', '0.00', '200.00', '0.00', '100.00']);
    assert.equal((await list(id)).items.length, 1);
    assert.equal((await refund(id, '100')).status, 201);
    assert.deepEqual(await balance(id), ['200.00', '100.00', '100.00', '0.00', '0.00']);
  });

  await t.test('a check-out with a pending amount is allowed and shows it; it can be paid later', async () => {
    const { id } = await reserve();
    await pay(id, 'anticipo', '80');
    await reservations.update(id, { status: 'en_estancia' });
    await source.getRepository(Room).update(room.id, { operationalState: 'ocupada' });
    assert.equal((await register(id, { type: 'anticipo', amountUsd: '10' })).status, 409);
    const exit = await request('POST', `/reservas/${id}/check-out`, reception, { operationalState: 'en_limpieza' });
    assert.equal(exit.status, 200);
    assert.equal(exit.body.saldo.pendingUsd, '120.00');
    const response = await pay(id, 'pago_completo', '120');
    assert.equal(response.body.saldo.pendingUsd, '0.00');
  });

  await t.test('simultaneous payments and refunds never exceed the limits', async () => {
    const { id } = await reserve();
    const payments = await Promise.all(
      Array.from({ length: 6 }, () => register(id, { type: 'pago_completo', amountUsd: '200' })),
    );
    assert.deepEqual(payments.map(({ status }) => status).sort(), [201, 409, 409, 409, 409, 409]);
    const refunds = await Promise.all(Array.from({ length: 6 }, () => refund(id, '90')));
    assert.deepEqual(refunds.map(({ status }) => status).sort(), [201, 201, 409, 409, 409, 409]);
    assert.deepEqual(await balance(id), ['200.00', '180.00', '20.00', '180.00', '0.00']);
  });

  await t.test('permissions, invalid data, and no way of changing a movement', async () => {
    const { id } = await reserve();
    const { body } = await pay(id, 'anticipo', '10');
    const path = `/reservas/${id}/movimientos`;
    assert.equal((await request('GET', path)).status, 401);
    assert.equal((await request('GET', `${path}/${body.id}`)).status, 401);
    assert.equal((await request('POST', path, undefined, {})).status, 401);
    for (const [change, status] of [
      [{ type: 'otro' }, 400],
      [{ method: 'cheque' }, 400],
      [{ amountUsd: 10 }, 400],
      [{ amountUsd: '-10' }, 400],
      [{ amountUsd: '10.005' }, 400],
      [{ reference: ' ' }, 400],
      [{ recordedBy: '1' }, 400],
      [{ amountUsd: '0' }, 422],
      [{ method: 'tarjeta', reference: '4111 1111 1111 1111' }, 422],
    ]) {
      const response = await register(id, { type: 'pago_parcial', amountUsd: '10', ...change });
      assert.equal(response.status, status, JSON.stringify(change));
    }
    assert.equal((await register('999999', { type: 'anticipo', amountUsd: '10' })).status, 404);
    for (const method of ['PATCH', 'PUT', 'DELETE']) {
      assert.equal((await request(method, `${path}/${body.id}`, admin)).status, 404, method);
    }
    assert.equal(await movements.countBy({ reservationId: id }), 1);
  });
});
