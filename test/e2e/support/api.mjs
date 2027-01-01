import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import { assertContract } from '../../integration/support/contract.mjs';

const PASSWORD = 'integration-password';

/** `api` sends real requests and compares every one of them, and its response, with the OpenAPI contract. */
export const test = base.extend({
  api: async ({ playwright }, use) => {
    const context = await playwright.request.newContext({ baseURL: process.env.E2E_BASE_URL });
    const send = async (method, path, token, body) => {
      const response = await context.fetch(`/api/v1${path}`, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        ...(body === undefined ? {} : { data: body }),
      });
      const [status, headers, text] = [response.status(), new Headers(response.headers()), await response.text()];
      assertContract({ method, path: `/api/v1${path}`, requestBody: body, status, headers, text });
      return { status, location: headers.get('location'), body: text === '' ? undefined : JSON.parse(text) };
    };
    const login = async (username, password = PASSWORD) => send('POST', '/auth/login', null, { username, password });
    const api = {
      send,
      login,
      admin: (await login('administrador')).body.accessToken,
      reception: (await login('recepcionista')).body.accessToken,
      /** Sends a request that has to succeed and returns its body. */
      async ok(method, path, token, body) {
        const response = await send(method, path, token, body);
        expect(response.status, `${method} ${path}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
        return response.body;
      },
      /** A room type with one room ready and a rate for the nights of [from, to). */
      async prepareRoom(from, to) {
        const name = randomUUID().slice(0, 8);
        const type = await api.ok('POST', '/tipos-habitacion', api.admin, { name, maxCapacity: 2 });
        const room = await api.ok('POST', '/habitaciones', api.admin, {
          number: name,
          roomTypeId: type.id,
          capacity: 2,
          location: 'Planta 1',
          operationalState: 'lista_para_ocupar',
        });
        const range = { roomTypeId: type.id, startsOn: from, endsOn: to, amountUsd: '80.00' };
        await api.ok('POST', '/tarifas/rango', api.admin, range);
        return { type, room };
      },
    };
    await use(api);
    await context.dispose();
  },
});

export const stay = (option, arrival, departure, fullName = 'Ana Vera') => ({
  ...option,
  arrival,
  departure,
  guests: 2,
  guest: { fullName, identityDocument: '0912345678' },
});

/** Date of the hotel, always at UTC-5. */
export const hotelDate = (days = 0) => new Date(Date.now() + (days * 24 - 5) * 3600000).toISOString().slice(0, 10);

export { expect };
