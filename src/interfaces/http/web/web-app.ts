import { Logger } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { ServerResponse } from 'node:http';

// `npm run build` leaves the staff interface next to the compiled API.
const WEB_ROOT = join(__dirname, '..', '..', '..', 'web');

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

/**
 * RNF-015: the staff interface, on the same origin as the API. Call it before `configureHttpApp`, so that the files are
 * not recorded as requests to the API. Its screens are in the fragment of the address, which never reaches the server.
 */
export function serveWebApp(app: INestApplication, root = WEB_ROOT): void {
  if (!existsSync(join(root, 'index.html'))) {
    new Logger('Web').warn('The staff interface is not compiled: run `npm run build`.');
    return;
  }
  const assets = join(root, 'assets') + sep;
  (app as NestExpressApplication).useStaticAssets(root, {
    setHeaders(response: ServerResponse, path: string) {
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
      // The name of an asset changes with its content; everything else has to be checked again.
      response.setHeader('Cache-Control', path.startsWith(assets) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}
