import { expect, hotelDate, stay, test } from './support/api.mjs';

test('CA-001 and CA-002: only a valid session opens a protected operation', async ({ api }) => {
  const { status, body } = await api.login('recepcionista');
  expect(status).toBe(200);
  expect((await api.send('GET', '/habitaciones', body.accessToken)).status).toBe(200);

  expect((await api.login('recepcionista', 'wrong-password')).status).toBe(400);
  for (const token of [null, 'not-a-token', `${body.accessToken}x`]) {
    expect((await api.send('GET', '/habitaciones', token)).status).toBe(401);
  }
});

test('CA-003 and CA-094: a receptionist cannot use the operations of an administrator', async ({ api }) => {
  const { type, room } = await api.prepareRoom('2091-01-01', '2091-01-10');
  const booking = await api.ok(
    'POST',
    '/reservas',
    api.reception,
    stay({ roomId: room.id }, '2091-01-02', '2091-01-04'),
  );
  const rates = await api.ok('GET', `/tarifas?roomTypeId=${type.id}`, api.admin);
  const login = await api.ok('POST', '/usuarios', api.admin, {
    username: `cuenta-${room.number}`,
    password: 'a-long-password',
    role: 'recepcionista',
  });
  const state = async () =>
    Promise.all(
      [
        `/usuarios/${login.id}`,
        `/habitaciones/${room.id}`,
        `/tipos-habitacion/${type.id}`,
        `/tarifas?roomTypeId=${type.id}`,
        `/reservas/${booking.id}`,
      ].map((path) => api.ok('GET', path, api.admin)),
    );

  const before = await state();
  for (const [method, path, body] of [
    ['PATCH', `/usuarios/${login.id}`, { role: 'administrador' }],
    ['PATCH', `/habitaciones/${room.id}`, { location: 'Otra' }],
    ['PATCH', `/tipos-habitacion/${type.id}`, { name: 'Otro' }],
    ['POST', `/habitaciones/${room.id}/bloqueos`, { startsOn: hotelDate(1) }],
    ['PATCH', `/tarifas/${rates.items[0].id}`, { amountUsd: '1.00' }],
    ['POST', `/reservas/${booking.id}/cancelar`, {}],
  ]) {
    expect((await api.send(method, path, api.reception, body)).status, `${method} ${path}`).toBe(403);
  }
  expect(await state()).toEqual(before);
  // The block was not created either: the room is still available.
  const query = `arrival=${hotelDate(400)}&departure=${hotelDate(401)}&guests=1&roomTypeId=${type.id}`;
  const { items } = await api.ok('GET', `/disponibilidad?${query}`, api.reception);
  expect(items[0].rooms.map(({ id }) => id)).toEqual([room.id]);
});

test('CA-086 and CA-087: only an administrator reads the audit, without guest data', async ({ api }) => {
  const { room } = await api.prepareRoom('2091-01-01', '2091-01-10');
  const { id } = await api.ok(
    'POST',
    '/reservas',
    api.reception,
    stay({ roomId: room.id }, '2091-01-02', '2091-01-04', 'Zenobia Quimi'),
  );
  const path = `/auditoria/eventos?resourceType=reserva&resourceId=${id}`;
  const { items } = await api.ok('GET', path, api.admin);
  expect(items.map(({ action, outcome }) => [action, outcome])).toEqual([['crear_reserva', 'exitoso']]);
  expect(JSON.stringify(items)).not.toMatch(/Zenobia|0912345678|password|eyJ/);

  const denied = await api.send('GET', path, api.reception);
  expect(denied.status).toBe(403);
  expect(denied.body).not.toHaveProperty('items');
});
