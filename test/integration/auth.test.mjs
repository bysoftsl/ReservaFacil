import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startTestApi } from './support/test-api.mjs';

// On a database of its own, because every access is recorded in the audit.
test('POST /api/v1/auth/login is mapped under the API prefix and rejects unknown accounts generically', async (t) => {
  const { app } = await startTestApi(t, 'auth');
  const baseUrl = await app.getUrl();
  const login = (path) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'missing', password: 'not-the-password' }),
    });

  const response = await login('/api/v1/auth/login');
  assert.equal(response.status, 400);
  assert.match(response.headers.get('content-type') ?? '', /^application\/problem\+json\b/);

  const problem = await response.json();
  assert.equal(problem.type, 'https://api.reservafacil.example/problemas/solicitud-invalida');
  assert.equal(problem.detail, 'Credenciales no válidas.');

  assert.equal((await login('/auth/login')).status, 404);
});
