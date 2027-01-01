import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { logRequests } from '../../infrastructure/observability/request-log';

/** HTTP setup shared by main.ts and the tests, so that both expose the same routes. */
export function configureHttpApp(app: INestApplication): void {
  app.use(logRequests);
  // /health stays outside the versioned API so that health probes do not change between API versions.
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
}
