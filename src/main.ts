import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureHttpApp } from './interfaces/http/configure-http-app';
import { setupApiDocs } from './interfaces/http/openapi/api-docs';
import { serveWebApp } from './interfaces/http/web/web-app';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: new ConsoleLogger({ json: true }) });
  serveWebApp(app);
  configureHttpApp(app);
  setupApiDocs(app);
  // Ends the requests in progress and the connections to the database before stopping.
  app.enableShutdownHooks();
  const config = app.get(ConfigService);
  const port = config.getOrThrow<number>('PORT');
  const host = config.get<string>('HOST');
  await (host ? app.listen(port, host) : app.listen(port));
}

void bootstrap().catch((error: unknown) => {
  Logger.error(error, 'Bootstrap');
  process.exitCode = 1;
});
