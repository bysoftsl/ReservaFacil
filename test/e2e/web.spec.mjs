import { assertContract } from '../integration/support/contract.mjs';
import { expect, hotelDate, stay, test as base } from './support/api.mjs';

const PASSWORD = 'integration-password';
const PHONE = { width: 360, height: 740 };

/** `web` opens the interface and checks every request it sends, and every error of the page. */
const test = base.extend({
  web: async ({ browser }, use) => {
    const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL, viewport: PHONE, locale: 'es-EC' });
    const problems = [];
    const checks = [];
    const addresses = [];
    const check = async (response) => {
      const request = response.request();
      const { pathname, search } = new URL(response.url());
      if (!pathname.startsWith('/api/')) return;
      addresses.push(pathname + search);
      const [headers, text] = [await response.allHeaders(), await response.text()];
      assertContract({
        method: request.method(),
        path: pathname + search,
        requestBody: request.postDataJSON() ?? undefined,
        status: response.status(),
        headers: new Headers(headers),
        text,
      });
    };
    const open = async (role = 'recepcionista') => {
      const page = await context.newPage();
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (entry) => {
        // The browser itself reports every rejected request.
        if (entry.type() === 'error' && !entry.text().startsWith('Failed to load resource'))
          problems.push(entry.text());
      });
      page.on('response', (response) =>
        checks.push(
          check(response).catch((error) => {
            // The browser forgets the answers that were still being read when a page is reloaded or closed.
            if (!error.message.startsWith('response.text:')) problems.push(error.message);
          }),
        ),
      );
      await page.goto('/');
      if (role !== null) {
        await page.getByLabel('Usuario').fill(role);
        await page.getByLabel('Contraseña').fill(PASSWORD);
        await page.getByRole('button', { name: 'Entrar' }).click();
        await expect(page.getByRole('heading', { name: /^Hoy,/ })).toBeVisible();
      }
      return page;
    };
    await use({ open, addresses });
    await Promise.all(checks);
    await context.close();
    expect(problems).toEqual([]);
  },
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const fits = async (page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
    0,
  );
const fillGuest = async (page, name, document) => {
  await page.getByLabel('Nombre completo').fill(name);
  await page.getByLabel('Cédula o pasaporte').fill(document);
};
const openReservation = async (page, { id }, name) => {
  await page.goto(`/#/reservas/${id}`);
  await expect(page.getByRole('heading', { name })).toBeVisible();
};

test('CA-104: the session belongs to a tab and ends when it is closed, left or revoked', async ({ api, web }) => {
  const page = await web.open(null);
  await page.goto('/#/reservas');
  await page.getByLabel('Usuario').fill('recepcionista');
  await page.getByLabel('Contraseña').fill('wrong-password');
  await button(page, 'Entrar').click();
  await expect(page.getByRole('alert')).toHaveText('El usuario o la contraseña no son correctos.');
  await page.getByLabel('Contraseña').fill(PASSWORD);
  await button(page, 'Entrar').click();
  // It continues to the address that was asked for.
  await expect(page.getByRole('heading', { name: 'Reservas' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Reservas' })).toBeVisible();

  const other = await web.open(null);
  await expect(button(other, 'Entrar')).toBeVisible();

  await page.getByRole('link', { name: 'Más' }).click();
  await button(page, 'Cerrar sesión').click();
  await expect(button(page, 'Entrar')).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))).toBe('[{},{}]');

  const username = `turno-${Date.now()}`;
  const account = { username, password: PASSWORD, role: 'recepcionista' };
  const { id } = await api.ok('POST', '/usuarios', api.admin, account);
  await other.getByLabel('Usuario').fill(username);
  await other.getByLabel('Contraseña').fill(PASSWORD);
  await button(other, 'Entrar').click();
  await expect(other.getByRole('heading', { name: /^Hoy,/ })).toBeVisible();
  await api.ok('POST', `/usuarios/${id}/desactivar`, api.admin);
  await button(other, 'Actualizar').click();
  await expect(other.getByText('Tu sesión ha terminado. Vuelve a entrar.')).toBeVisible();
});

test('CA-105: reception books, collects and registers the whole stay from a phone', async ({ api, web }) => {
  const today = hotelDate();
  const { type, room } = await api.prepareRoom(today, hotelDate(5));
  const page = await web.open();
  await fits(page);

  await page.getByRole('link', { name: 'Nueva' }).click();
  await page.getByLabel('Salida').fill(today);
  await expect(page.getByText('La salida debe ser posterior a la entrada.')).toBeVisible();
  await page.getByLabel('Salida').fill(hotelDate(2));
  const option = page.locator('.row', { hasText: type.name });
  await expect(option).toContainText('1 libre · $160.00 en total');
  await fits(page);
  await button(option, 'Elegir').click();
  await page.getByLabel('Habitación').selectOption({ label: `${room.number} · Planta 1` });
  await fillGuest(page, '   ', '0912345678');
  await button(page, 'Revisar').click();
  await expect(page.getByRole('alert')).toHaveText('El nombre y el documento del huésped son obligatorios.');
  await fillGuest(page, 'Inés <b>Bravo</b>', '0912345678');
  await button(page, 'Revisar').click();
  await expect(page.getByText('$160.00').last()).toBeVisible();
  await fits(page);
  // Going back keeps what was typed.
  await button(page, 'Atrás').click();
  await expect(page.getByLabel('Cédula o pasaporte')).toHaveValue('0912345678');
  await button(page, 'Revisar').click();
  await button(page, 'Confirmar reserva').dblclick();
  await expect(page.getByRole('heading', { name: 'Inés <b>Bravo</b>' })).toBeVisible();
  await expect(page.getByText('Confirmada', { exact: true })).toBeVisible();
  const list = await api.ok('POST', '/reservas/busquedas', api.reception, { text: room.number });
  expect(list.items).toHaveLength(1);
  await fits(page);

  await button(page, 'Registrar pago').click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Importe en USD').fill('160,01');
  await button(sheet, 'Registrar pago').click();
  await expect(sheet.getByRole('alert')).toHaveText('No puede superar lo pendiente: $160.00.');
  await sheet.getByLabel('Importe en USD').fill('60,5');
  await fits(page);
  await button(sheet, 'Registrar pago').dblclick();
  await expect(page.getByText('$99.50')).toBeVisible();
  await expect(page.getByText('Anticipo')).toHaveCount(1);

  await page.getByRole('link', { name: 'Hoy' }).click();
  await page.getByRole('link', { name: room.number }).click();
  await button(page, 'Registrar entrada').click();
  const early = sheet.getByRole('checkbox');
  if (await early.count()) await early.check();
  await button(sheet, 'Registrar entrada').click();
  await expect(page.getByText('En estancia')).toBeVisible();

  await button(page, 'Registrar salida').click();
  await expect(sheet).toContainText('Quedan por pagar $99.50');
  await sheet.getByLabel('La habitación queda').selectOption('en_limpieza');
  await button(sheet, 'Registrar salida').click();
  await expect(page.getByText('Finalizada')).toBeVisible();
  expect((await api.ok('GET', `/habitaciones/${room.id}`, api.admin)).operationalState).toBe('en_limpieza');
  await button(page, 'Registrar pago').click();
  await button(sheet, 'Registrar pago').click();
  await expect(page.getByText('Pago completo')).toBeVisible();
  await expect(button(page, 'Registrar pago')).toHaveCount(0);
});

test('CA-106: without a room, the request waits and it is not shown as a reservation', async ({ api, web }) => {
  const [from, to] = [hotelDate(20), hotelDate(22)];
  const { type, room } = await api.prepareRoom(from, to);
  await api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, from, to));
  const page = await web.open();
  await page.getByRole('link', { name: 'Nueva' }).click();
  await page.getByLabel('Entrada').fill(from);
  await page.getByLabel('Salida').fill(to);
  const option = page.locator('.row', { hasText: type.name });
  await expect(option).toContainText('Sin habitación en esas fechas');
  await button(option, 'Poner en espera').click();
  await fillGuest(page, 'Luis Paz', '0999999999');
  await button(page, 'Revisar').click();
  await button(page, 'Guardar en lista de espera').click();
  await expect(page.getByRole('heading', { name: 'En lista de espera' })).toBeVisible();
  await expect(page.getByText('Todavía no es una reserva')).toBeVisible();
});

test('CA-109: reception cleans the rooms, and only an administrator puts them out of service', async ({ api, web }) => {
  const today = hotelDate();
  const { room } = await api.prepareRoom(today, hotelDate(3));
  const booking = await api.ok(
    'POST',
    '/reservas',
    api.reception,
    stay({ roomId: room.id }, today, hotelDate(1), 'Eva'),
  );
  const state = async () => (await api.ok('GET', `/habitaciones/${room.id}`, api.admin)).operationalState;
  const page = await web.open();
  await page.getByRole('link', { name: 'Habitaciones' }).click();
  const tile = page.locator('.room', { hasText: room.number });
  const panel = page.getByRole('dialog');
  await fits(page);
  for (const [action, name, next] of [
    ['Pedir limpieza', 'Por limpiar', 'pendiente_de_limpieza'],
    ['Empezar limpieza', 'En limpieza', 'en_limpieza'],
    ['Interrumpir limpieza', 'Por limpiar', 'pendiente_de_limpieza'],
    ['Empezar limpieza', 'En limpieza', 'en_limpieza'],
  ]) {
    await tile.click();
    await expect(button(panel, 'Poner fuera de servicio')).toHaveCount(0);
    await expect(button(panel, 'Bloquear fechas')).toHaveCount(0);
    await fits(page);
    await button(panel, action).click();
    await expect(tile).toContainText(name);
    expect(await state()).toBe(next);
  }
  // The back button of the phone only closes the room.
  await tile.click();
  await expect(panel).toBeVisible();
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect(tile).toBeVisible();

  // From the reservation that cannot start yet, and with a change made meanwhile from another device.
  await openReservation(page, booking, 'Eva');
  await page.getByRole('link', { name: 'Ver habitación' }).click();
  await expect(button(panel, 'Marcar como lista')).toBeVisible();
  await api.ok('PATCH', `/habitaciones/${room.id}/estado-operativo`, api.admin, {
    operationalState: 'fuera_de_servicio_o_mantenimiento',
  });
  await button(panel, 'Marcar como lista').click();
  await expect(panel.getByRole('alert')).toContainText('Solo un administrador');
  await page.reload();
  await expect(panel).toContainText('Solo el administrador puede ponerla en servicio.');
  await expect(button(panel, 'Volver a poner en servicio')).toHaveCount(0);

  const admin = await web.open('administrador');
  await admin.goto(`/#/habitaciones/${room.id}`);
  await button(admin, 'Volver a poner en servicio').click();
  await expect(admin.locator('.room', { hasText: room.number })).toContainText('Por limpiar');
  await admin.locator('.room', { hasText: room.number }).click();
  await button(admin, 'Poner fuera de servicio').click();
  await expect(admin.locator('.room', { hasText: room.number })).toContainText('Fuera de servicio');
  expect(await state()).toBe('fuera_de_servicio_o_mantenimiento');
});

test('an occupied room shows its guest and cannot be changed by hand', async ({ api, web }) => {
  const today = hotelDate();
  const { room } = await api.prepareRoom(today, hotelDate(3));
  const { id } = await api.ok(
    'POST',
    '/reservas',
    api.reception,
    stay({ roomId: room.id }, today, hotelDate(1), 'Iván'),
  );
  const early = new Date(Date.now() - 5 * 3600000).getUTCHours() < 15;
  await api.ok('POST', `/reservas/${id}/check-in`, api.reception, early ? { anticipado: true } : {});
  const page = await web.open('administrador');
  await page.goto(`/#/habitaciones/${room.id}`);
  const panel = page.getByRole('dialog');
  await expect(panel).toContainText('Iván, hasta el');
  await expect(panel.getByRole('button')).toHaveText(['Bloquear fechas', 'Volver']);
  await panel.getByRole('link', { name: 'Ver reserva' }).click();
  await expect(page.getByRole('heading', { name: 'Iván' })).toBeVisible();
});

test('CA-110: an administrator blocks dates, changes them and releases the room', async ({ api, web }) => {
  const { room } = await api.prepareRoom(hotelDate(), hotelDate(20));
  await api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, hotelDate(5), hotelDate(7)));
  const page = await web.open('administrador');
  await page.goto(`/#/habitaciones/${room.id}`);
  const panel = page.getByRole('dialog');
  const tile = page.locator('.room', { hasText: room.number });
  const blocks = async () =>
    (await api.ok('GET', `/bloqueos?roomId=${room.id}&status=vigente`, api.admin)).items.map(({ startsOn, endsOn }) => [
      startsOn,
      endsOn,
    ]);
  await button(panel, 'Bloquear fechas').click();
  await panel.getByLabel('Desde').fill(hotelDate(2));
  await button(panel, 'Bloquear').click();
  await expect(panel.getByRole('alert')).toContainText('sin habitación compatible a una reserva confirmada');
  await panel.getByLabel('Libre otra vez el').fill(hotelDate(2));
  await button(panel, 'Bloquear').click();
  await expect(panel.getByRole('alert')).toContainText('después del primer día bloqueado');
  expect(await blocks()).toEqual([]);
  // The day on which the room is free again is the arrival of the reservation.
  await panel.getByLabel('Libre otra vez el').fill(hotelDate(5));
  await fits(page);
  await button(panel, 'Bloquear').click();
  await expect(tile).toContainText('Bloqueo el');
  expect(await blocks()).toEqual([[hotelDate(2), hotelDate(5)]]);

  await tile.click();
  await fits(page);
  await button(panel, 'Cambiar').click();
  await panel.getByLabel('Desde').fill(hotelDate());
  await button(panel, 'Guardar').click();
  await expect(tile).toContainText('Bloqueada');
  expect(await blocks()).toEqual([[hotelDate(), hotelDate(5)]]);

  const reception = await web.open();
  await reception.goto(`/#/habitaciones/${room.id}`);
  await expect(reception.getByRole('dialog')).toContainText('libre otra vez el');
  await expect(button(reception, 'Desbloquear')).toHaveCount(0);

  await tile.click();
  await button(panel, 'Desbloquear').click();
  await expect(page.getByRole('status')).toHaveText(`Habitación ${room.number} desbloqueada`);
  await expect(tile).not.toContainText('Bloque');
  expect(await blocks()).toEqual([]);
});

test('CA-111: the waiting list says who fits, confirms with the price and withdraws', async ({ api, web }) => {
  const [from, to] = [hotelDate(30), hotelDate(32)];
  const { type, room } = await api.prepareRoom(from, to);
  const option = { roomTypeId: type.id };
  const booking = await api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, from, to));
  const first = `Primera ${room.number}`;
  const second = `Segunda ${room.number}`;
  await api.ok('POST', '/reservas', api.reception, stay(option, from, to, first));
  await api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, from, to, second));
  const page = await web.open();
  await page.getByRole('link', { name: 'Más' }).click();
  await page.getByRole('link', { name: /Lista de espera/ }).click();
  const row = (name) => page.locator('.row', { hasText: name });
  await expect(row(first)).toContainText('Sin habitación todavía');
  await expect(button(row(first), 'Confirmar')).toBeDisabled();
  await expect(row(second)).toContainText(`habitación ${room.number}`);
  await fits(page);

  await api.ok('POST', `/reservas/${booking.id}/cancelar`, api.admin, {});
  await page.reload();
  for (const name of [first, second]) await expect(row(name)).toContainText('Ya hay habitación · $160.00');
  // Somebody else takes the room while the person is deciding.
  await button(row(first), 'Confirmar').click();
  const sheet = page.getByRole('dialog');
  const taken = await api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, from, to));
  await button(sheet, 'Confirmar reserva').click();
  await expect(sheet.getByRole('alert')).toHaveText('No hay disponibilidad para confirmar la solicitud.');
  await button(sheet, 'Volver').click();
  await expect(row(first)).toContainText('Sin habitación todavía');

  await button(row(first), 'Retirar').click();
  await button(sheet, 'Retirar').click();
  await expect(row(first)).toHaveCount(0);

  await api.ok('POST', `/reservas/${taken.id}/cancelar`, api.admin, {});
  await page.reload();
  await button(row(second), 'Confirmar').click();
  await expect(sheet).toContainText('$160.00');
  await button(sheet, 'Confirmar reserva').dblclick();
  await expect(page.getByRole('heading', { name: second })).toBeVisible();
  await expect(page.getByText('Confirmada', { exact: true })).toBeVisible();
});

test('CA-112: an administrator decides on the changes that reception asked for', async ({ api, web }) => {
  const { room } = await api.prepareRoom(hotelDate(1), hotelDate(10));
  const name = `Cambio ${room.number}`;
  const book = (from, to, guest) =>
    api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, hotelDate(from), hotelDate(to), guest));
  const first = await book(1, 3, name);
  const blocker = await book(3, 5, 'Otra Persona');
  const ask = () =>
    api.ok('PATCH', `/reservas/${first.id}`, api.reception, { arrival: hotelDate(2), departure: hotelDate(5) });
  const current = () => api.ok('GET', `/reservas/${first.id}`, api.admin);
  await ask();

  const page = await web.open('administrador');
  await expect(page.getByText(/por aprobar/).first()).toBeVisible();
  await page.getByRole('link', { name: 'Revisar' }).click();
  const item = page.getByRole('region', { name });
  await expect(item).toContainText('recepcionista');
  await expect(item).toContainText(`habitación ${room.number}`);
  await fits(page);
  const sheet = page.getByRole('dialog');

  await button(item, 'Rechazar').click();
  await button(sheet, 'Rechazar').click();
  await expect(item).toHaveCount(0);
  expect(await current()).toMatchObject({ status: 'confirmada', arrival: hotelDate(1), departure: hotelDate(3) });

  // There is still no room: nothing changes until the cancellation is authorised.
  await ask();
  await page.reload();
  await button(item, 'Aprobar').click();
  await button(sheet, 'Comprobar y aprobar').click();
  await expect(sheet).toContainText('Todavía no ha cambiado nada');
  await button(sheet, 'Volver').click();
  expect(await current()).toMatchObject({ status: 'confirmada', arrival: hotelDate(1) });

  await api.ok('POST', `/reservas/${blocker.id}/cancelar`, api.admin, {});
  await button(item, 'Aprobar').click();
  await button(sheet, 'Comprobar y aprobar').dblclick();
  await expect(page.getByRole('status')).toHaveText('Reserva actualizada. Total: $240.00');
  expect(await current()).toMatchObject({ status: 'confirmada', arrival: hotelDate(2), departure: hotelDate(5) });

  await book(5, 7, 'Otra Persona');
  await api.ok('PATCH', `/reservas/${first.id}`, api.reception, { departure: hotelDate(6) });
  await page.reload();
  await button(item, 'Aprobar').click();
  await button(sheet, 'Comprobar y aprobar').click();
  await button(sheet, 'Cancelar y pasar a espera').click();
  await expect(item).toHaveCount(0);
  expect((await current()).status).toBe('cancelada');
});

test('CA-113: the rates of each night are seen by both roles and set by an administrator', async ({ api, web }) => {
  const { type } = await api.prepareRoom(hotelDate(0), hotelDate(2));
  const ratesOf = async () =>
    (await api.ok('GET', `/tarifas?roomTypeId=${type.id}`, api.admin)).items.map(({ night, amountUsd }) => [
      night,
      amountUsd,
    ]);
  const page = await web.open('administrador');
  await page.goto('/#/tarifas');
  await button(page, type.name).click();
  const nights = page.locator('.cal button');
  await expect(nights).toHaveCount(28);
  await expect(nights.nth(1)).toContainText('$80');
  await expect(nights.nth(2)).toContainText('—');
  await fits(page);

  const sheet = page.getByRole('dialog');
  await nights.nth(1).click();
  await sheet.getByLabel('Precio por noche en USD').fill('0');
  await button(sheet, 'Guardar').click();
  await expect(sheet.getByRole('alert')).toContainText('mayor que cero');
  await sheet.getByLabel('Precio por noche en USD').fill('95,5');
  await button(sheet, 'Guardar').click();
  await expect(nights.nth(1)).toContainText('$95.50');

  await button(page, 'Poner tarifa a varias noches').click();
  await expect(sheet.getByLabel('Primera noche')).toHaveValue(hotelDate(2));
  await sheet.getByLabel('Primera noche').fill(hotelDate(1));
  await sheet.getByLabel('Última noche').fill(hotelDate(3));
  await sheet.getByLabel('Precio por noche en USD').fill('120');
  await button(sheet, 'Guardar').click();
  await expect(sheet).toContainText('1 ya tiene tarifa: $95.50');
  await fits(page);
  await button(sheet, 'Volver').click();
  await expect(nights.nth(2)).toContainText('—');

  await button(page, 'Poner tarifa a varias noches').click();
  await sheet.getByLabel('Última noche').fill(hotelDate(3));
  await sheet.getByLabel('Precio por noche en USD').fill('120');
  await button(sheet, 'Guardar').click();
  await expect(nights.nth(3)).toContainText('$120');
  expect(await ratesOf()).toEqual([
    [hotelDate(0), '80.00'],
    [hotelDate(1), '95.50'],
    [hotelDate(2), '120.00'],
    [hotelDate(3), '120.00'],
  ]);
  await expect(button(page, 'Semanas anteriores')).toBeDisabled();
  await button(page, 'Semanas siguientes').click();
  await expect(nights.first()).toContainText('—');
  await button(page, 'Semanas anteriores').click();
  await expect(nights.nth(1)).toContainText('$95.50');

  const reception = await web.open();
  await reception.getByRole('link', { name: 'Más' }).click();
  await reception.getByRole('link', { name: /Tarifas/ }).click();
  await button(reception, type.name).click();
  await expect(reception.locator('.cal')).toContainText('$95.50');
  await expect(reception.locator('.cal button')).toHaveCount(0);
  await expect(button(reception, 'Poner tarifa a varias noches')).toHaveCount(0);
});

test('CA-118: a new price for many nights is confirmed first and keeps the reservations', async ({ api, web }) => {
  const { type, room } = await api.prepareRoom(hotelDate(1), hotelDate(4));
  const booking = await api.ok(
    'POST',
    '/reservas',
    api.reception,
    stay({ roomId: room.id }, hotelDate(1), hotelDate(3)),
  );
  const page = await web.open('administrador');
  await page.goto('/#/tarifas');
  await button(page, type.name).click();
  const nights = page.locator('.cal button');
  const sheet = page.getByRole('dialog');
  await expect(nights.nth(1)).toContainText('$80');
  await button(page, 'Poner tarifa a varias noches').click();
  await sheet.getByLabel('Primera noche').fill(hotelDate(2));
  await sheet.getByLabel('Última noche').fill(hotelDate(5));
  await sheet.getByLabel('Precio por noche en USD').fill('150');
  await button(sheet, 'Guardar').click();
  await expect(sheet).toContainText('De las 4 noches');
  await expect(sheet).toContainText('2 ya tienen tarifa: $80.00');
  await button(sheet, 'Cambiar el precio').dblclick();
  await expect(page.getByRole('status')).toHaveText('Tarifa puesta en 4 noches');
  await expect(nights.nth(1)).toContainText('$80');
  for (const night of [2, 3, 4, 5]) await expect(nights.nth(night)).toContainText('$150');
  await expect(nights.nth(6)).toContainText('—');
  expect((await api.ok('GET', `/reservas/${booking.id}`, api.admin)).totalUsd).toBe('160.00');
});

test('CA-114: an administrator adds, changes and deactivates types and rooms', async ({ web }) => {
  const name = `Tipo ${Date.now()}`;
  const number = String(Date.now()).slice(-8);
  const page = await web.open('administrador');
  await page.getByRole('link', { name: 'Más' }).click();
  await page.getByRole('link', { name: /Tipos y habitaciones/ }).click();
  const sheet = page.getByRole('dialog');
  const type = page.getByRole('region', { name });
  const room = type.locator('.row', { hasText: number });

  await button(page, 'Añadir tipo').click();
  await sheet.getByLabel('Nombre').fill(name);
  await sheet.getByLabel('Máximo de huéspedes').fill('2');
  await button(sheet, 'Guardar').click();
  await expect(type).toContainText('Hasta 2 huéspedes');

  await button(page, 'Añadir habitación').click();
  await sheet.getByLabel('Número').fill(number);
  await sheet.getByLabel('Huéspedes').fill('3');
  await sheet.getByLabel('Tipo').selectOption({ label: `${name} (hasta 2)` });
  await sheet.getByLabel('Piso o ubicación').fill('Planta 9');
  await button(sheet, 'Guardar').click();
  await expect(sheet.getByRole('alert')).toHaveText('La capacidad supera el máximo del tipo.');
  await sheet.getByLabel('Huéspedes').fill('2');
  await button(sheet, 'Guardar').click();
  await expect(room).toContainText('Planta 9');
  await fits(page);

  await button(type, 'Editar tipo').click();
  await button(sheet, 'Desactivar').click();
  await button(sheet, 'Desactivar').click();
  await expect(sheet.getByRole('alert')).toHaveText('No se puede desactivar un tipo con habitaciones activas.');
  await button(sheet, 'Volver').click();
  await button(sheet, 'Volver').click();

  await room.click();
  await button(sheet, 'Guardar').click();
  await expect(sheet.getByRole('alert')).toHaveText('No has cambiado ningún dato.');
  await sheet.getByLabel('Piso o ubicación').fill('Ático');
  await button(sheet, 'Guardar').click();
  await expect(room).toContainText('Ático');
  await room.click();
  await button(sheet, 'Desactivar').click();
  await expect(sheet).toContainText('puedes volver a activarla');
  await button(sheet, 'Desactivar').click();
  await expect(room).toContainText('Desactivada');
  await room.click();
  await button(sheet, 'Volver a activar').click();
  await expect(room).not.toContainText('Desactivada');
});

test('CA-115: taxes and charges are added to new prices and not to confirmed ones', async ({ api, web }) => {
  const { type, room } = await api.prepareRoom(hotelDate(1), hotelDate(3));
  const booking = await api.ok(
    'POST',
    '/reservas',
    api.reception,
    stay({ roomId: room.id }, hotelDate(1), hotelDate(2)),
  );
  const totalOf = async () => {
    const query = `arrival=${hotelDate(2)}&departure=${hotelDate(3)}&guests=2&roomTypeId=${type.id}`;
    return (await api.ok('GET', `/disponibilidad?${query}`, api.admin)).items[0].totalUsd;
  };
  const page = await web.open('administrador');
  await page.goto('/#/impuestos');
  const sheet = page.getByRole('dialog');
  const add = async (fields) => {
    await button(page, 'Añadir').click();
    await fields();
    await button(sheet, 'Guardar').click();
  };
  const [tax, charge] = [`Impuesto ${type.name}`, `Cargo ${type.name}`];
  const row = (name) => page.locator('.row', { hasText: name });
  await add(async () => {
    await sheet.getByLabel('Nombre').fill(tax);
    await sheet.getByRole('textbox', { name: 'Porcentaje' }).fill('101');
  });
  await expect(sheet.getByRole('alert')).toContainText('hasta 100');
  await sheet.getByRole('textbox', { name: 'Porcentaje' }).fill('12,5');
  await sheet.getByLabel('Calcularlo también sobre los cargos').check();
  await button(sheet, 'Guardar').click();
  await expect(row(tax)).toContainText('12,5 % de las noches y los cargos');
  await add(async () => {
    await sheet.getByLabel('Qué es').selectOption('cargo');
    await sheet.getByLabel('Nombre').fill(charge);
    await sheet.getByLabel('Se calcula como').selectOption('fijo_por_noche');
    await sheet.getByLabel('Importe en USD').fill('4');
    await expect(sheet.getByLabel('Calcularlo también sobre los cargos')).toHaveCount(0);
  });
  await expect(row(charge)).toContainText('$4.00 por noche');
  await fits(page);
  expect(await totalOf()).toBe('94.50');
  expect((await api.ok('GET', `/reservas/${booking.id}`, api.admin)).totalUsd).toBe('80.00');

  // From a percentage that also applies to the charges to a fixed amount, which cannot.
  await row(tax).click();
  await sheet.getByLabel('Se calcula como').selectOption('fijo_por_estancia');
  await button(sheet, 'Guardar').click();
  await expect(row(tax)).toContainText('$12.50 por estancia');
  expect(await totalOf()).toBe('96.50');

  for (const name of [tax, charge]) {
    await row(name).click();
    await button(sheet, 'Desactivar').click();
    await button(sheet, 'Desactivar').click();
    await expect(row(name)).toContainText('Desactivado');
  }
  expect(await totalOf()).toBe('80.00');
});

test('CA-116: an administrator manages the accounts without losing the last one', async ({ api, web }) => {
  const username = `persona-${Date.now()}`;
  const page = await web.open('administrador');
  await page.goto('/#/personal');
  const sheet = page.getByRole('dialog');
  const row = page.locator('.row', { hasText: username });
  const own = page.locator('.row', { hasText: 'Tu cuenta' });
  await expect(own).toContainText('administrador');

  await button(page, 'Añadir cuenta').click();
  await sheet.getByLabel('Usuario').fill(username);
  await sheet.getByLabel('Contraseña', { exact: true }).fill(' con espacios ');
  await sheet.getByLabel('Repite la contraseña').fill('con espacios');
  await button(sheet, 'Guardar').click();
  await expect(sheet.getByRole('alert')).toHaveText('Las contraseñas no coinciden.');
  await sheet.getByLabel('Contraseña', { exact: true }).fill('corta');
  await sheet.getByLabel('Repite la contraseña').fill('corta');
  await button(sheet, 'Guardar').click();
  await expect(sheet.getByRole('alert')).toContainText('al menos 12 caracteres');
  await sheet.getByLabel('Contraseña', { exact: true }).fill(' con espacios ');
  await sheet.getByLabel('Repite la contraseña').fill(' con espacios ');
  await button(sheet, 'Guardar').click();
  await expect(row).toContainText('Recepcionista');
  await fits(page);
  const { body: session } = await api.login(username, ' con espacios ');
  expect((await api.login(username, 'con espacios')).status).toBe(400);

  await row.click();
  await sheet.getByLabel('Permisos').selectOption('administrador');
  await button(sheet, 'Guardar').click();
  await expect(row).toContainText('Administrador');
  expect((await api.send('GET', '/habitaciones', session.accessToken)).status).toBe(401);
  await row.click();
  await button(sheet, 'Desactivar').click();
  await button(sheet, 'Desactivar').click();
  await expect(row).toContainText('Desactivada');
  expect((await api.login(username, ' con espacios ')).status).toBe(400);
  await row.click();
  await button(sheet, 'Volver a activar').click();
  await expect(row).not.toContainText('Desactivada');

  // Whoever leaves the last administrator without permissions is stopped; here, the person acts on their own account.
  const other = await web.open(null);
  await other.getByLabel('Usuario').fill(username);
  await other.getByLabel('Contraseña').fill(' con espacios ');
  await button(other, 'Entrar').click();
  await expect(other.getByRole('heading', { name: /^Hoy,/ })).toBeVisible();
  await other.goto('/#/personal');
  await other.locator('.row', { hasText: 'Tu cuenta' }).click();
  await button(other.getByRole('dialog'), 'Desactivar').click();
  await expect(other.getByRole('dialog')).toContainText('Es tu cuenta');
  await button(other.getByRole('dialog'), 'Desactivar').click();
  await expect(other.getByText('Tu sesión ha terminado. Vuelve a entrar.')).toBeVisible();

  const administrators = (await api.ok('GET', '/usuarios?limit=100', api.admin)).items.filter(
    ({ role, active }) => role === 'administrador' && active,
  );
  expect(administrators).toHaveLength(1);
  await own.click();
  await sheet.getByLabel('Permisos').selectOption('recepcionista');
  await button(sheet, 'Guardar').click();
  await expect(sheet.getByRole('alert')).toHaveText('Debe quedar al menos un administrador activo.');
});

test('CA-117: an administrator consults the audit, and reception has no administration', async ({ api, web }) => {
  const { room } = await api.prepareRoom(hotelDate(1), hotelDate(3));
  await api.ok('PATCH', `/habitaciones/${room.id}`, api.admin, { location: 'Planta 3' });
  await api.login('recepcionista', 'wrong-password');
  const page = await web.open('administrador');
  await page.goto('/#/auditoria');
  const change = page.locator('.row', { hasText: `Habitación ${room.number} · Datos: ubicación` });
  await expect(change).toContainText('Cambió una habitación');
  await expect(change).toContainText('administrador');
  await fits(page);
  await page.getByLabel('Resultado').selectOption('fallido');
  await page.getByLabel('Persona').selectOption({ label: 'recepcionista' });
  await page.getByRole('textbox', { name: 'Desde' }).fill(hotelDate(0));
  await page.getByRole('textbox', { name: 'Hasta' }).fill(hotelDate(0));
  await button(page, 'Filtrar').click();
  await expect(change).toHaveCount(0);
  await expect(page.locator('.row').first()).toContainText('Inicio de sesión');
  await expect(page.locator('.row').first()).toContainText('Fallido');
  await page.getByRole('textbox', { name: 'Hasta' }).fill(hotelDate(-1));
  await page.getByRole('textbox', { name: 'Desde' }).fill('');
  await button(page, 'Filtrar').click();
  await expect(page.getByText('No hay nada registrado con esos filtros.')).toBeVisible();

  const reception = await web.open();
  await reception.getByRole('link', { name: 'Más' }).click();
  await expect(reception.getByRole('link', { name: /Lista de espera/ })).toBeVisible();
  await expect(reception.getByRole('heading', { name: 'Administración' })).toHaveCount(0);
  for (const section of ['cambios', 'tipos', 'impuestos', 'personal', 'auditoria']) {
    await reception.goto(`/#/${section}`);
    await expect(reception.getByRole('heading', { name: 'Solo para administradores' })).toBeVisible();
  }
});

test('CA-107: an administrator is asked before a change cancels the reservation', async ({ api, web }) => {
  const { room } = await api.prepareRoom(hotelDate(1), hotelDate(10));
  const book = (from, to, name) =>
    api.ok('POST', '/reservas', api.reception, stay({ roomId: room.id }, hotelDate(from), hotelDate(to), name));
  const first = await book(1, 3, 'Olga Ruiz');
  await book(3, 5, 'Otra Persona');
  const status = async () => (await api.ok('GET', `/reservas/${first.id}`, api.admin)).status;
  const extend = async (page) => {
    await openReservation(page, first, 'Olga Ruiz');
    await button(page, 'Cambiar reserva').click();
    await page.getByRole('dialog').getByLabel('Salida').fill(hotelDate(4));
    await button(page.getByRole('dialog'), 'Comprobar y guardar').click();
  };

  const reception = await web.open();
  await extend(reception);
  await expect(reception.getByRole('status')).toContainText('espera la aprobación del administrador');
  await expect(button(reception, 'Cancelar reserva')).toHaveCount(0);

  const admin = await web.open('administrador');
  await extend(admin);
  const sheet = admin.getByRole('dialog', { name: 'No hay habitación' });
  await expect(sheet).toContainText('Todavía no ha cambiado nada');
  await button(sheet, 'Volver').click();
  expect(await status()).toBe('confirmada');
  await extend(admin);
  await button(sheet, 'Cancelar y pasar a espera').click();
  await expect(admin.getByText('Cancelada', { exact: true })).toBeVisible();
  expect(await status()).toBe('cancelada');
});

test('assigns and changes the room, corrects the guest, and only an administrator refunds', async ({ api, web }) => {
  const [from, to] = [hotelDate(1), hotelDate(3)];
  const { type, room } = await api.prepareRoom(from, to);
  const other = await api.ok('POST', '/habitaciones', api.admin, {
    number: `${type.name}-b`,
    roomTypeId: type.id,
    capacity: 2,
    location: 'Planta 2',
    operationalState: 'lista_para_ocupar',
  });
  const booking = await api.ok(
    'POST',
    '/reservas',
    api.reception,
    stay({ roomTypeId: type.id }, from, to, 'Rita Mora'),
  );
  const page = await web.open();
  await openReservation(page, booking, 'Rita Mora');
  const sheet = page.getByRole('dialog');
  for (const [action, submit, target] of [
    ['Asignar habitación', 'Asignar', room],
    ['Cambiar habitación', 'Cambiar', other],
  ]) {
    await button(page, action).click();
    await sheet.getByLabel('Habitación').selectOption(target.id);
    await button(sheet, submit).click();
    await expect(page.locator('dd').first()).toHaveText(target.number);
  }

  await button(page, 'Corregir datos').click();
  await button(sheet, 'Guardar').click();
  await expect(sheet.getByRole('alert')).toHaveText('No has cambiado ningún dato.');
  await sheet.getByLabel('Correo').fill('rita@example.com');
  await button(sheet, 'Guardar').click();
  await expect(page.getByText('rita@example.com')).toBeVisible();

  await api.ok('POST', `/reservas/${booking.id}/movimientos`, api.reception, {
    type: 'anticipo',
    amountUsd: '50.00',
    method: 'efectivo',
  });
  await page.reload();
  await expect(page.getByText('Anticipo')).toBeVisible();
  await expect(button(page, 'Registrar reembolso')).toHaveCount(0);

  const admin = await web.open('administrador');
  await openReservation(admin, booking, 'Rita Mora');
  await button(admin, 'Registrar reembolso').click();
  const refund = admin.getByRole('dialog');
  await refund.getByLabel('Importe en USD').fill('20');
  await refund.getByLabel('Motivo').fill('Cobro duplicado');
  await button(refund, 'Registrar reembolso').click();
  await expect(admin.getByText('Cobro duplicado')).toBeVisible();
  await button(admin, 'Cancelar reserva').click();
  await expect(refund).toContainText('Ha pagado $30.00');
  await button(refund, 'Cancelar reserva').click();
  await expect(admin.getByText('Cancelada', { exact: true })).toBeVisible();
});

test('CA-108: finds a guest without putting the name in the address', async ({ api, web }) => {
  const { room } = await api.prepareRoom(hotelDate(1), hotelDate(3));
  const option = { roomId: room.id };
  await api.ok('POST', '/reservas', api.reception, stay(option, hotelDate(1), hotelDate(2), 'Zoé Quiñónez'));
  const page = await web.open();
  await page.getByRole('link', { name: 'Reservas' }).click();
  await button(page, 'Finalizadas').click();
  await expect(page.getByLabel('Entrada desde')).toHaveValue(hotelDate(-30));
  await page.getByLabel('Buscar').fill('quinonez zoe');
  await page.getByLabel('Buscar').press('Enter');
  await expect(button(page, 'Todas')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Entrada desde')).toHaveValue('');
  await page.getByRole('link', { name: /Zoé Quiñónez/ }).click();
  await expect(page.getByRole('heading', { name: 'Zoé Quiñónez' })).toBeVisible();
  await page.getByRole('link', { name: '← Volver' }).click();
  await expect(page.getByLabel('Buscar')).toHaveValue('quinonez zoe');
  await button(page, 'Canceladas').click();
  await expect(page.getByText('No hay reservas con esos filtros.')).toBeVisible();
  await fits(page);
  expect(web.addresses.filter((address) => /zoe|qui/i.test(address))).toEqual([]);
});

test('explains a lost connection and lets the person try again', async ({ web }) => {
  const page = await web.open();
  await page.route('**/api/v1/reservas?*', (route) => route.abort());
  await page.getByRole('link', { name: 'Reservas' }).click();
  await expect(page.getByRole('alert')).toContainText('No hay conexión con el servidor.');
  await page.unroute('**/api/v1/reservas?*');
  await button(page, 'Reintentar').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the interface is served with a strict policy and without hiding unknown addresses', async ({ request }) => {
  const url = (path) => process.env.E2E_BASE_URL + path;
  const index = await request.get(url('/'));
  expect(index.status()).toBe(200);
  expect(index.headers()).toMatchObject({
    'cache-control': 'no-cache',
    'content-security-policy': expect.stringContaining("frame-ancestors 'none'"),
    'x-content-type-options': 'nosniff',
  });
  const [, script] = /src="(\/assets\/[^"]+\.js)"/.exec(await index.text());
  expect((await request.get(url(script))).headers()['cache-control']).toContain('immutable');
  for (const path of ['/reservas', '/package.json', '/..%2fmain.js', '/api/v1/nada']) {
    const response = await request.get(url(path));
    expect(response.status(), path).toBeGreaterThanOrEqual(400);
    expect(response.headers()['content-type'], path).toContain('application/problem+json');
  }
});
