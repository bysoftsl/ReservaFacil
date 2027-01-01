import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { hash } from 'bcrypt';
import mysql from 'mysql2/promise';
import { DataSource } from 'typeorm';
import { StaffUser } from '../../../dist/infrastructure/persistence/typeorm/entities/staff-user.entity.js';
import ormconfig from '../../../dist/infrastructure/persistence/typeorm/ormconfig.js';
import { configureHttpApp } from '../../../dist/interfaces/http/configure-http-app.js';
import { setupApiDocs } from '../../../dist/interfaces/http/openapi/api-docs.js';
import { serveWebApp } from '../../../dist/interfaces/http/web/web-app.js';
import { assertContract } from './contract.mjs';

/**
 * Starts the real API on a migrated database of its own, removed when the test ends. `source` is independent from the
 * connections of the API. Call it once per test file: the configuration travels in process.env.
 */
export async function startTestApi(t, name) {
  const database = `reservafacil_${name}_${randomUUID().replaceAll('-', '')}`;
  const options = ormconfig.default.options;
  const connection = await mysql.createConnection({
    host: options.host,
    port: options.port,
    user: options.username,
    password: options.password,
  });
  const source = new DataSource({ ...options, database });
  let created = false;
  let app;
  t.after(async () => {
    try {
      if (app) await app.close();
      if (source.isInitialized) await source.destroy();
    } finally {
      try {
        if (created) await connection.query('DROP DATABASE ??', [database]);
      } finally {
        await connection.end();
      }
    }
  });
  await connection.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [database]);
  created = true;
  await source.initialize();
  await source.runMigrations();

  process.env.DB_NAME = database;
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = randomBytes(48).toString('base64url');
  const { AppModule } = await import('../../../dist/app.module.js');
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  serveWebApp(app);
  configureHttpApp(app);
  setupApiDocs(app);
  await app.listen(0, '127.0.0.1');
  const baseUrl = `${await app.getUrl()}/api/v1`;

  const request = async (method, path, token, body) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    const { status, headers } = response;
    assertContract({ method, path: `/api/v1${path}`, requestBody: body, status, headers, text });
    return { status, headers, body: text === '' ? undefined : JSON.parse(text) };
  };

  const password = 'integration-password';
  const users = source.getRepository(StaffUser);
  const passwordHash = await hash(password, 4);
  const tokens = {};
  for (const role of ['administrador', 'recepcionista']) {
    await users.save(users.create({ username: role, passwordHash, role }));
    const response = await request('POST', '/auth/login', undefined, { username: role, password });
    assert.equal(response.status, 200);
    tokens[role] = response.body.accessToken;
  }
  return { app, source, database, request, admin: tokens.administrador, reception: tokens.recepcionista };
}
