import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { AuditEvent } from '../../dist/infrastructure/persistence/typeorm/entities/audit-event.entity.js';
import { StaffUser } from '../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import { createFirstAdmin, hasActiveAdmin } from '../../dist/scripts/first-admin.js';
import { startTestApi } from './support/test-api.mjs';

test('the command that creates the first administrator', { timeout: 60000 }, async (t) => {
  const { source, database, request } = await startTestApi(t, 'first_admin');
  const users = source.getRepository(StaffUser);
  const events = source.getRepository(AuditEvent);
  const account = { username: 'gerencia', password: 'clave-de-gerencia' };

  await t.test('does nothing while there is an active administrator', async () => {
    const before = await users.find();
    assert.equal(await hasActiveAdmin(source), true);
    await assert.rejects(createFirstAdmin(source, account), /Ya existe un administrador activo/);
    assert.deepEqual(await users.find(), before);
  });

  await users.update({ username: 'administrador' }, { active: false });

  await t.test('applies the rules of the API and does not take the account of somebody else', async () => {
    const before = await users.find();
    assert.equal(await hasActiveAdmin(source), false);
    for (const [change, message] of [
      [{ username: ' ' }, /nombre de usuario/],
      [{ username: 'x'.repeat(101) }, /nombre de usuario/],
      [{ password: 'corta' }, /al menos 12/],
      [{ password: 'ñ'.repeat(37) }, /72 bytes/],
      [{ username: 'recepcionista' }, /Ya existe una cuenta/],
      [{ username: 'administrador' }, /Ya existe una cuenta/],
    ]) {
      await assert.rejects(createFirstAdmin(source, { ...account, ...change }), message);
    }
    assert.deepEqual(await users.find(), before);
  });

  await t.test('two simultaneous runs create a single account, which can sign in and is audited', async () => {
    const results = await Promise.allSettled([
      createFirstAdmin(source, account),
      createFirstAdmin(source, { ...account, username: 'direccion' }),
    ]);
    assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
    const [admin, ...others] = await users.findBy({ role: 'administrador', active: true });
    assert.deepEqual(others, []);
    assert.ok(!admin.passwordHash.includes(account.password));

    const login = await request('POST', '/auth/login', null, { username: admin.username, password: account.password });
    assert.equal(login.status, 200);
    assert.equal((await request('GET', `/usuarios/${admin.id}`, login.body.accessToken)).status, 200);
    const [event, ...more] = await events.findBy({ action: 'crear_usuario' });
    assert.deepEqual(more, []);
    assert.deepEqual([event.resourceId, event.accountId, event.outcome], [admin.id, null, 'exitoso']);
  });

  await t.test('only reads the data from a terminal', async () => {
    const run = (...args) =>
      spawnSync(process.execPath, ['dist/scripts/create-first-admin.js', ...args], {
        env: { ...process.env, DB_NAME: database },
        input: 'otra\nclave-por-tuberia\nclave-por-tuberia\n',
        encoding: 'utf8',
      });
    for (const [result, message] of [
      [run(), /terminal interactiva/],
      [run('otra', 'clave-en-argumentos'), /no admite argumentos/],
    ]) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, message);
      assert.doesNotMatch(result.stdout + result.stderr, /clave-/);
    }
  });
});
