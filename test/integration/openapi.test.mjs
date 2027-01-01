import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { startTestApi } from './support/test-api.mjs';

/** Valid bodies for the operations that read them before looking for the resource. */
const bodies = {
  'PATCH /usuarios/{id}': { role: 'recepcionista' },
  'PATCH /tipos-habitacion/{id}': { name: 'Otro' },
  'PATCH /habitaciones/{id}': { location: 'Otra' },
  'PATCH /habitaciones/{id}/estado-operativo': { operationalState: 'en_limpieza' },
  'POST /habitaciones/{id}/bloqueos': { startsOn: '2090-01-01' },
  'PATCH /bloqueos/{id}': { startsOn: '2090-01-01' },
  'PATCH /tarifas/{id}': { amountUsd: '10.00' },
  'PATCH /impuestos-y-cargos/{id}': { active: false },
  'PUT /reservas/{id}/habitacion': { roomId: '1' },
  'PATCH /reservas/{id}': { guests: 1 },
  'POST /reservas/{id}/cancelar': {},
  'POST /reservas/{id}/check-in': {},
  'POST /reservas/{id}/check-out': { operationalState: 'en_limpieza' },
  'PATCH /reservas/{id}/huesped': { phone: '099' },
  'POST /reservas/{id}/movimientos': { type: 'anticipo', amountUsd: '1.00', method: 'efectivo' },
};

test('the OpenAPI contract (task 16)', { timeout: 60000 }, async (t) => {
  const { app, request, admin, reception } = await startTestApi(t, 'openapi');
  const url = await app.getUrl();
  const contract = JSON.parse(await readFile('docs/openapi.json', 'utf8'));

  await t.test('docs/openapi.json is the contract of this version of the code', async () => {
    const published = await (await fetch(`${url}/api/docs-json`)).json();
    assert.deepEqual(published, contract, 'run `npm run openapi` and commit docs/openapi.json');
    assert.equal((await fetch(`${url}/api/docs`)).status, 200);
  });

  // `request` already compares every response with the contract.
  await t.test('every operation answers 400, 401, 403 and 404 as documented', async () => {
    let checked = 0;
    for (const [fullPath, operations] of Object.entries(contract.paths)) {
      const path = fullPath.replace('/api/v1', '');
      for (const [verb, { description, responses, security }] of Object.entries(operations)) {
        const method = verb.toUpperCase();
        if (path === '/health') continue;
        const body = bodies[`${method} ${path}`];
        const to = (id) => path.replace(/\{\w+\}/g, id);
        const answers = async (status, target, token) => {
          const response = await request(method, target, token, body);
          assert.equal(response.status, status, `${method} ${target}: ${JSON.stringify(response.body)}`);
          checked += 1;
        };
        if (security.length > 0) await answers(401, to('1'), null);
        if (!description.includes('recepcionista.') && security.length > 0) await answers(403, to('1'), reception);
        if (!path.includes('{')) {
          if (method === 'GET' && responses[400]) await answers(400, `${path}?unknown=1`, admin);
          if (method === 'POST') await answers(400, path, admin);
          continue;
        }
        await answers(400, to('abc'), admin);
        await answers(404, to('999999999'), admin);
      }
    }
    assert.ok(checked > 150, `${checked} answers checked`);
  });
});
