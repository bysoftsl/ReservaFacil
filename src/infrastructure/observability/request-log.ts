import { Logger } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { ensureRequestId } from '../../interfaces/http/request-id.interceptor';
import type { StaffRequest } from '../auth/auth.decorators';

type RoutedRequest = StaffRequest & { route?: { path?: unknown } };

const logger = new Logger('HTTP');

/**
 * RNF-008 and RNF-009: one entry for each request, whatever its end. It has the pattern of the route instead of the
 * address, and neither the body nor the headers, so that no password, token or guest data can reach it.
 */
export function logRequests(request: RoutedRequest, response: ServerResponse, next: () => void): void {
  const startedAt = new Date();
  const start = performance.now();
  const requestId = ensureRequestId(response);
  response.once('close', () => {
    const route = request.route?.path;
    logger.log({
      event: 'request',
      at: startedAt.toISOString(),
      requestId,
      method: request.method,
      route: typeof route === 'string' ? route : null,
      // The client left before receiving the whole answer.
      status: response.writableFinished ? response.statusCode : null,
      durationMs: Math.round(performance.now() - start),
      accountId: request.staff?.id ?? null,
    });
  });
  next();
}
