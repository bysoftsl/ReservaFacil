import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PricingRuleEntity } from '../../dist/infrastructure/persistence/typeorm/entities/pricing-rule.entity.js';
import { ReservationPrice } from '../../dist/infrastructure/persistence/typeorm/entities/reservation-price.entity.js';
import { Reservation } from '../../dist/infrastructure/persistence/typeorm/entities/reservation.entity.js';
import { RoomRate } from '../../dist/infrastructure/persistence/typeorm/entities/room-rate.entity.js';
import { startTestApi } from './support/test-api.mjs';

test('taxes, charges and totals (task 13)', { timeout: 60000 }, async (t) => {
  const { source, request, admin, reception } = await startTestApi(t, 'pricing');
  const rules = source.getRepository(PricingRuleEntity);
  const prices = source.getRepository(ReservationPrice);

  const created = async (path, body, token = admin) => {
    const response = await request('POST', path, token, body);
    assert.equal(response.status, 201, `${path}: ${JSON.stringify(response.body)}`);
    return response.body;
  };
  const type = await created('/tipos-habitacion', { name: 'Doble', maxCapacity: 2 });
  const rooms = [];
  for (const number of ['101', '102', '103']) {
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
  for (const [startsOn, endsOn, amountUsd] of [
    ['2090-05-10', '2090-05-11', '100'],
    ['2090-05-11', '2090-05-20', '120'],
  ]) {
    await created('/tarifas/rango', { roomTypeId: type.id, startsOn, endsOn, amountUsd });
  }
  const reserve = (option, departure = '2090-05-12') =>
    created(
      '/reservas',
      {
        ...option,
        arrival: '2090-05-10',
        departure,
        guests: 2,
        guest: { fullName: 'Ana Vera', identityDocument: '0912345678' },
      },
      reception,
    );
  const read = async (id) => (await request('GET', `/reservas/${id}`, reception)).body;
  const versions = async (id, query = '') => {
    const response = await request('GET', `/reservas/${id}/importes${query}`, reception);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const offer = async () => {
    const path = '/disponibilidad?arrival=2090-05-10&departure=2090-05-12&guests=2';
    return (await request('GET', path, reception)).body.items[0];
  };
  const change = (id, body, token = admin) => request('PATCH', `/impuestos-y-cargos/${id}`, token, body);

  const plain = await reserve({ roomId: rooms[0].id });
  await t.test('without any configuration the total is the base amount, with an empty breakdown', async () => {
    assert.equal(plain.baseAmountUsd, '220.00');
    assert.equal(plain.totalUsd, '220.00');
    const { items } = await versions(plain.id);
    assert.equal(items.length, 1);
    assert.deepEqual(items[0].concepts, []);
    assert.deepEqual((await offer()).concepts, []);
    assert.equal((await offer()).totalUsd, '220.00');
  });

  const taxBody = { kind: 'impuesto', name: 'Impuesto de prueba', mode: 'porcentaje', value: '12.50' };
  const chargeBody = { kind: 'cargo', name: 'Limpieza', mode: 'fijo_por_noche', value: '2.5' };

  await t.test('CA-084, CA-002: reception and anonymous requests cannot configure', async () => {
    const existing = await rules.save({ ...taxBody, name: 'Existente', appliesToCharges: false, active: false });
    for (const [token, status] of [
      [null, 401],
      [reception, 403],
    ]) {
      for (const body of [taxBody, chargeBody]) {
        assert.equal((await request('POST', '/impuestos-y-cargos', token, body)).status, status);
      }
      assert.equal((await change(existing.id, { value: '1' }, token)).status, status);
      assert.equal((await request('GET', '/impuestos-y-cargos', token)).status, status);
    }
    assert.equal((await request('GET', `/reservas/${plain.id}/importes`)).status, 401);
    assert.equal(await rules.count(), 1);
    assert.equal((await rules.findOneByOrFail({ id: existing.id })).value, '12.500000');
    await rules.delete(existing.id);
  });

  await t.test('rejects invalid configurations without writing', async () => {
    for (const [body, status] of [
      [{ ...taxBody, kind: 'otro' }, 400],
      [{ ...taxBody, mode: 'otro' }, 400],
      [{ ...taxBody, name: ' ' }, 400],
      [{ ...taxBody, value: 12 }, 400],
      [{ ...taxBody, value: '-1' }, 400],
      [{ ...taxBody, active: true }, 400],
      [{ ...taxBody, value: '0' }, 422],
      [{ ...taxBody, value: '101' }, 422],
      [{ ...chargeBody, value: '1.005' }, 422],
      [{ ...chargeBody, appliesToCharges: true }, 422],
    ]) {
      const response = await request('POST', '/impuestos-y-cargos', admin, body);
      assert.equal(response.status, status, JSON.stringify(body));
    }
    assert.equal(await rules.count(), 0);
  });

  let tax;
  let charge;
  await t.test('CA-047: an administrator creates, reads, lists and modifies taxes and charges', async () => {
    const response = await request('POST', '/impuestos-y-cargos', admin, { ...taxBody, appliesToCharges: true });
    assert.equal(response.status, 201);
    tax = response.body;
    assert.equal(response.headers.get('location'), `/api/v1/impuestos-y-cargos/${tax.id}`);
    assert.deepEqual(tax, { ...taxBody, id: tax.id, value: '12.5', appliesToCharges: true, active: true });
    charge = await created('/impuestos-y-cargos', { ...chargeBody, value: '1' });
    charge = (await change(charge.id, { value: '2.5' })).body;
    assert.equal(charge.value, '2.50');
    assert.deepEqual((await request('GET', `/impuestos-y-cargos/${tax.id}`, admin)).body, tax);
    const list = (await request('GET', '/impuestos-y-cargos', admin)).body;
    assert.deepEqual(list, { items: [tax, charge], nextCursor: null });

    const duplicate = await request('POST', '/impuestos-y-cargos', admin, { ...taxBody, name: 'impuesto DE prueba' });
    assert.equal(duplicate.status, 409);
    assert.equal((await change(charge.id, { name: taxBody.name })).status, 409);
    assert.equal((await change(charge.id, {})).status, 400);
    assert.equal((await change(charge.id, { kind: 'impuesto' })).status, 400);
    assert.equal((await change('999999', { value: '1' })).status, 404);
  });

  // 220 base + 5 (2 nights at 2.50) + 12.5 % of 225 = 28.125, rounded up to 28.13.
  const concepts = () => [
    { ...pick(charge), ruleId: charge.id, amountUsd: '5.00' },
    { ...pick(tax), ruleId: tax.id, amountUsd: '28.13' },
  ];
  const pick = ({ kind, name, mode, value, appliesToCharges }) => ({ kind, name, mode, value, appliesToCharges });
  let taxed;

  await t.test('CA-046, CA-048, CA-049: the same exact total when offering, reserving and reading', async () => {
    const offered = await offer();
    taxed = await reserve({ roomId: rooms[1].id });
    assert.equal(taxed.totalUsd, '253.13');
    const { resultado, ...stored } = taxed;
    assert.equal(resultado, 'reserva_confirmada');
    assert.deepEqual(await read(taxed.id), stored);
    const { items } = await versions(taxed.id);
    const [{ id, createdAt, ...version }] = items;
    assert.match(id, /^\d+$/);
    assert.ok(Math.abs(Date.now() - Date.parse(createdAt)) < 30000);
    assert.deepEqual(version, {
      version: 1,
      nights: [
        { night: '2090-05-10', amountUsd: '100.00' },
        { night: '2090-05-11', amountUsd: '120.00' },
      ],
      baseAmountUsd: '220.00',
      concepts: concepts(),
      totalUsd: '253.13',
      currency: 'USD',
    });
    assert.equal(offered.totalUsd, '253.13');
    assert.equal(offered.currency, 'USD');
    assert.deepEqual(offered.concepts, concepts());
  });

  await t.test('changing the configuration or the rates does not alter a reservation', async () => {
    const before = await versions(taxed.id);
    assert.equal((await change(tax.id, { value: '20', name: 'Impuesto nuevo' })).status, 200);
    assert.equal((await change(charge.id, { active: false })).status, 200);
    const rate = await source.getRepository(RoomRate).findOneByOrFail({ night: '2090-05-10' });
    assert.equal((await request('PATCH', `/tarifas/${rate.id}`, admin, { amountUsd: '110' })).status, 200);
    assert.deepEqual(await versions(taxed.id), before);
    assert.equal((await read(taxed.id)).totalUsd, '253.13');
    assert.equal((await read(plain.id)).totalUsd, '220.00');
    assert.equal((await offer()).totalUsd, '276.00'); // 230 base + 20 %, without the inactive charge.
  });

  await t.test('only a change of dates or type recalculates, and keeps the previous version', async () => {
    const modify = (body) => request('PATCH', `/reservas/${taxed.id}`, reception, body);
    const sameDates = await modify({ guests: 1 });
    assert.equal(sameDates.body.reserva.totalUsd, '253.13');
    assert.equal((await versions(taxed.id)).items.length, 1);

    const [original] = (await versions(taxed.id)).items;
    const longer = await modify({ departure: '2090-05-13' });
    assert.equal(longer.body.reserva.baseAmountUsd, '350.00');
    assert.equal(longer.body.reserva.totalUsd, '420.00');
    const { items } = await versions(taxed.id);
    assert.deepEqual(items[0], original);
    assert.equal(items.length, 2);
    assert.equal(items[1].version, 2);
    assert.equal(items[1].totalUsd, '420.00');
    assert.equal(items[1].nights.length, 3);
    assert.deepEqual(
      items[1].concepts.map(({ name, value, amountUsd }) => [name, value, amountUsd]),
      [['Impuesto nuevo', '20', '70.00']],
    );

    const first = await versions(taxed.id, '?limit=1');
    assert.equal(first.items.length, 1);
    assert.equal(first.items[0].nights.length, 2);
    assert.deepEqual((await versions(taxed.id, `?limit=1&cursor=${first.nextCursor}`)).items, [items[1]]);
    assert.equal((await request('GET', '/reservas/999999/importes', reception)).status, 404);
  });

  await t.test('CA-090: a rejected calculation leaves no amount and no version', async () => {
    const before = [await read(taxed.id), await prices.count()];
    const response = await request('PATCH', `/reservas/${taxed.id}`, reception, { departure: '2090-05-21' });
    assert.equal(response.status, 409);
    assert.equal(response.body.totalUsd, undefined);
    assert.deepEqual([await read(taxed.id), await prices.count()], before);
  });

  await t.test('a failure while saving the breakdown rolls the reservation back', async () => {
    const count = await source.getRepository(Reservation).count();
    await source.query(
      "CREATE TRIGGER fail_line BEFORE INSERT ON reservation_price_line FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced'",
    );
    try {
      const response = await request('POST', '/reservas', reception, {
        roomId: rooms[2].id,
        arrival: '2090-05-10',
        departure: '2090-05-12',
        guests: 2,
        guest: { fullName: 'Ana Vera', identityDocument: '0912345678' },
      });
      assert.equal(response.status, 500);
    } finally {
      await source.query('DROP TRIGGER fail_line');
    }
    assert.equal(await source.getRepository(Reservation).count(), count);
  });

  await t.test('the migration keeps the base amount as the total of earlier reservations', async () => {
    // Later migrations are undone too, until the one of this task.
    const applied = async () =>
      (await source.query("SELECT COUNT(*) AS total FROM migrations WHERE name LIKE 'PricingRules%'"))[0].total;
    while (Number(await applied()) > 0) await source.undoLastMigration();
    await source.runMigrations();
    const stored = await read(taxed.id);
    assert.equal(stored.baseAmountUsd, '350.00');
    assert.equal(stored.totalUsd, '350.00');
    const { items } = await versions(taxed.id);
    assert.equal(items.length, 1);
    assert.equal(items[0].version, 1);
    assert.equal(items[0].totalUsd, '350.00');
    assert.deepEqual([items[0].nights, items[0].concepts], [[], []]);
  });
});
