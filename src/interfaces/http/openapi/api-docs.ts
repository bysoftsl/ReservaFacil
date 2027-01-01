import type { INestApplication } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { buildOpenApiDocument } from './openapi-document';

/** Anybody who reaches the server can read the documentation, so production only has it when `API_DOCS=true`. */
export function areApiDocsEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.API_DOCS === undefined || env.API_DOCS === '' ? env.NODE_ENV !== 'production' : env.API_DOCS === 'true';
}

/** `/api/docs` and `/api/docs-json`. */
export function setupApiDocs(app: INestApplication): void {
  if (!areApiDocsEnabled(process.env)) return;
  SwaggerModule.setup('api/docs', app, () => buildOpenApiDocument(app), { jsonDocumentUrl: 'api/docs-json' });
}
