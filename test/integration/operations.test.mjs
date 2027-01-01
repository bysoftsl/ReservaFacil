import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { calcularInforme, comprobar } from '../../scripts/disponibilidad.mjs';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import { assertContract } from './support/contract.mjs';
import { startTestApi } from './support/test-api.mjs';

const run = promisify(execFile);

test('operation (task 17)', { timeout: 60000 }, async (t) => {
  const { app, source, database, request, admin, reception } = await startTestApi(t, 'operations');
  const guest = { fullName: 'Zenobia Quimi', identityDocument: '0912345678', email: 'zenobia@example.com' };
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
    endsOn: '2090-05-31',
    amountUsd: '100',
  });
  const reserve = (arrival, departure) =>
    created('/reservas', { roomId: room.id, arrival, departure, guests: 2, guest });
  const booking = await reserve('2090-05-02', '2090-05-04');

  await t.test('PA-010: a new password, role or state closes the sessions of the account', async () => {
    const password = 'first-password-1';
    const { id } = await created('/usuarios', { username: 'turno', password, role: 'recepcionista' });
    const login = async (secret = password) => {
      const response = await request('POST', '/auth/login', null, { username: 'turno', password: secret });
      assert.equal(response.status, 200);
      return response.body.accessToken;
    };
    const status = async (token) => (await request('GET', '/habitaciones', token)).status;
    const change = async (body) => assert.equal((await request('PATCH', `/usuarios/${id}`, admin, body)).status, 200);

    const first = await login();
    await change({ username: 'turno' });
    await change({ role: 'recepcionista', active: true });
    assert.equal(await status(first), 200, 'nothing that affects the access has changed');

    await change({ password: 'second-password-2' });
    assert.equal(await status(first), 401);
    const second = await login('second-password-2');
    assert.equal(await status(second), 200);

    assert.equal((await request('POST', `/usuarios/${id}/desactivar`, admin)).status, 204);
    assert.equal(await status(second), 401);
    await change({ active: true });
    assert.equal(await status(second), 401, 'reactivating the account does not reopen its sessions');

    const third = await login('second-password-2');
    await change({ role: 'administrador' });
    await change({ role: 'recepcionista' });
    assert.equal(await status(third), 401, 'nor does recovering the role');
    assert.equal(await status(reception), 200, 'the other accounts keep their sessions');
  });

  await t.test('CA-070: a log entry for each request identifies it without private data', async () => {
    const entries = [];
    const keep = (level) => (message, context) => entries.push({ level, context, message });
    app.useLogger({ log: keep('log'), error: keep('error'), warn: keep('warn'), debug() {}, verbose() {} });
    t.after(() => app.useLogger(false));
    const requests = () => entries.filter(({ message }) => message.event === 'request').map(({ message }) => message);
    const logged = async (response) => {
      const requestId = response.headers.get('x-request-id');
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const found = requests().filter((entry) => entry.requestId === requestId);
        if (found.length > 0) {
          assert.equal(found.length, 1);
          return found[0];
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('The request was not logged.');
    };

    const ok = await logged(await request('GET', `/reservas/${booking.id}?`, reception));
    assert.ok(Math.abs(Date.now() - Date.parse(ok.at)) < 30000);
    assert.ok(ok.durationMs >= 0);
    const accountId = (await source.getRepository(StaffUser).findOneByOrFail({ username: 'recepcionista' })).id;
    assert.deepEqual([ok.method, ok.route, ok.status, ok.accountId], ['GET', '/api/v1/reservas/:id', 200, accountId]);

    const wrong = { username: 'typed-name', password: 'typed-secret' };
    assert.equal((await logged(await request('POST', '/auth/login', null, wrong))).status, 400);
    assert.equal((await logged(await request('GET', '/reservas', 'typed-token'))).status, 401);
    const unknown = await logged(await request('GET', '/typed-path?q=typed-query', admin));
    assert.deepEqual([unknown.route, unknown.status], [null, 404]);
    assert.equal((await logged(await request('PATCH', `/reservas/${booking.id}/huesped`, admin, guest))).status, 200);

    // The database rejects the change with a message that repeats the name of the guest.
    await source.query(
      `CREATE TRIGGER guest_down BEFORE UPDATE ON guest FOR EACH ROW
         BEGIN DECLARE reason VARCHAR(128) DEFAULT CONCAT('bad ', NEW.full_name);
         SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = reason; END`,
    );
    let failed;
    try {
      failed = await request('PATCH', `/reservas/${booking.id}/huesped`, admin, { fullName: 'Zenobia Q.' });
    } finally {
      await source.query('DROP TRIGGER guest_down');
    }
    assert.equal(failed.status, 500);
    assert.equal((await logged(failed)).status, 500);
    const requestId = failed.headers.get('x-request-id');
    const [failure, ...others] = entries.filter(({ message }) => message.event === 'error');
    assert.deepEqual(others, []);
    assert.equal(failure.level, 'error');
    assert.equal(failure.message.requestId, requestId);
    assert.equal(failure.message.error, 'QueryFailedError');
    assert.ok(failure.message.stack.length > 0);

    const text = JSON.stringify(entries);
    for (const secret of ['Zenobia', guest.identityDocument, guest.email, 'typed-', admin, reception]) {
      assert.ok(!text.includes(secret), secret);
    }
  });

  await t.test('CA-069: a copy restores the service with everything saved until then', async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'reservafacil-test-'));
    const restored = `${database}_r`;
    const env = { ...process.env, DB_NAME: database };
    const script = (name, ...args) => run(process.execPath, [`scripts/${name}.mjs`, ...args], { env });
    let server;
    t.after(async () => {
      if (server && server.exitCode === null) {
        const exited = once(server, 'exit');
        server.kill();
        await exited;
      }
      await source.query(`DROP DATABASE IF EXISTS \`${restored}\``);
      await rm(folder, { recursive: true, force: true });
    });

    const { archivo, bytes } = JSON.parse((await script('copia', folder)).stdout);
    assert.ok(bytes > 1000);
    assert.equal((await readdir(folder)).length, 1, 'no partial file is left');
    const rows = async (name) => {
      const tables = await source.query(
        'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name',
        [name],
      );
      const counts = {};
      for (const table of tables) {
        const [{ total }] = await source.query(`SELECT COUNT(*) AS total FROM \`${name}\`.\`${table.name}\``);
        counts[table.name] = Number(total);
      }
      return counts;
    };
    const saved = await rows(database);
    await reserve('2090-05-10', '2090-05-12');

    // Neither an existing database nor a damaged file can do any harm.
    await assert.rejects(script('restaurar', archivo, database), /La restauración falló/);
    const damaged = join(folder, 'damaged.sql.gz');
    await writeFile(damaged, (await readFile(archivo)).subarray(0, bytes - 100));
    await assert.rejects(script('restaurar', damaged, restored), /La restauración falló/);
    assert.deepEqual(await rows(restored), {});

    const { stdout } = await script('restaurar', archivo, restored);
    assert.equal(JSON.parse(stdout).base, restored);
    assert.deepEqual(await rows(restored), saved);

    // The real program, as it would start on the recovered server.
    const port = await freePort();
    server = spawn(process.execPath, ['dist/main.js'], {
      env: { ...env, DB_NAME: restored, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'production' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const lines = [];
    createInterface({ input: server.stdout }).on('line', (line) => lines.push(line));
    const url = `http://127.0.0.1:${port}`;
    for (let attempt = 0; !(await comprobar(`${url}/health`)).includes(',operativo,'); attempt += 1) {
      assert.ok(attempt < 100 && server.exitCode === null, 'the restored service does not start');
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const headers = { Authorization: `Bearer ${admin}` };
    const response = await fetch(`${url}/api/v1/reservas`, { headers });
    assert.equal(response.status, 200);
    assert.deepEqual(
      (await response.json()).items.map(({ id }) => id),
      [booking.id],
    );
    assert.equal((await fetch(`${url}/api/docs`)).status, 404);
    for (const line of lines) assert.doesNotThrow(() => JSON.parse(line), line);
    assert.ok(lines.some((line) => JSON.parse(line).message.route === '/api/v1/reservas'));
  });

  await t.test('CA-071: /health and the percentage of operating time', async () => {
    const url = `${await app.getUrl()}/health`;
    assert.match(await comprobar(url), /^\d{4}-[\d-]+T[\d:.]+Z,operativo,\d+\n$/);
    const broken = createServer((_request, response) => response.writeHead(503).end());
    broken.listen(0, '127.0.0.1');
    await once(broken, 'listening');
    const brokenUrl = `http://127.0.0.1:${broken.address().port}/health`;
    assert.match(await comprobar(brokenUrl), /,caido,/);
    broken.close();
    await once(broken, 'close');
    assert.match(await comprobar(brokenUrl), /,caido,/);

    const minute = (value, state) => `2031-03-10T00:${String(value).padStart(2, '0')}:00.000Z,${state},5\n`;
    const csv = [0, 1, 2, 3, 4, 5, 6, 7].map((value) => minute(value, value === 3 ? 'caido' : 'operativo')).join('');
    assert.deepEqual(calcularInforme(csv, '2031-03-10T00:00:00Z', '2031-03-10T00:10:00Z'), {
      desde: '2031-03-10T00:00:00.000Z',
      hasta: '2031-03-10T00:10:00.000Z',
      comprobaciones: 8,
      caidas: 1,
      disponibilidadPorcentaje: 87.5,
      sinMedir: 2,
    });
    assert.equal(calcularInforme(csv, '2031-03-10T00:04:00Z').disponibilidadPorcentaje, 100);
    assert.equal(calcularInforme(csv).comprobaciones, 8);
    assert.throws(() => calcularInforme(csv, '2031-04-01T00:00:00Z', '2031-04-02T00:00:00Z'));
    assert.throws(() => calcularInforme('', undefined, undefined));
  });

  await t.test('/health reports that the database is not available', async (t) => {
    t.mock.method(app.get(source.constructor), 'query', () => Promise.reject(new Error('down')));
    const response = await fetch(`${await app.getUrl()}/health`);
    const { status, headers } = response;
    assert.equal(status, 503);
    assertContract({ method: 'GET', path: '/health', status, headers, text: await response.text() });
  });
});

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}
