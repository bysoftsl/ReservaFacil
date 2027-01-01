import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { configureHttpApp } from '../interfaces/http/configure-http-app';
import { buildOpenApiDocument } from '../interfaces/http/openapi/openapi-document';

/** Writes docs/openapi.json. In preview mode Nest does not connect to the database. */
async function writeOpenApi(): Promise<void> {
  const app = await NestFactory.create(AppModule, { preview: true, abortOnError: false, logger: ['error'] });
  configureHttpApp(app);
  await writeFile('docs/openapi.json', `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`);
}

writeOpenApi().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
