import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ServerResponse } from 'node:http';
import { catchError, mergeMap, Observable } from 'rxjs';
import { AUDIT_PORT } from '../../application/ports/out/audit.port';
import type { AuditPort } from '../../application/ports/out/audit.port';
import { ensureRequestId } from '../../interfaces/http/request-id.interceptor';
import { auditContext, rejectionEvent, successEvents } from './audit-context';
import type { AuditContext, AuditedRequest } from './audit-context';
import { AUDITED } from './audited.decorator';
import type { AuditDefinition } from './audited.decorator';

// 400 is a malformed request, not an attempt; 401 has no account; 5xx errors are in the operational log.
const REJECTED_STATUSES = [403, 404, 409, 422];

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuditedRequest>();
    const definition = this.reflector.get<AuditDefinition | undefined>(AUDITED, context.getHandler());
    const current: AuditContext = {
      requestId: ensureRequestId(http.getResponse<ServerResponse>()),
      request,
      definition,
      recorded: false,
    };
    // `handle` keeps the context in which it is called for the controller, and Nest subscribes after this method returns:
    // both need to be inside.
    return new Observable((subscriber) =>
      auditContext.run(current, () => {
        const response = next.handle();
        return (definition === undefined ? response : this.recorded(response, definition, current)).subscribe(
          subscriber,
        );
      }),
    );
  }

  private recorded(
    response: Observable<unknown>,
    definition: AuditDefinition,
    current: AuditContext,
  ): Observable<unknown> {
    return response.pipe(
      mergeMap(async (body) => {
        // The data is not sent if its reading cannot be recorded.
        if (definition.query === true) await this.audit.record(successEvents(definition, current.request, body));
        else if (!current.recorded) this.logger.error(`An audited change was not recorded (${current.requestId}).`);
        return body;
      }),
      catchError(async (error: unknown) => {
        if (error instanceof HttpException && REJECTED_STATUSES.includes(error.getStatus())) {
          await this.recordRejection(definition, current);
        }
        throw error;
      }),
    );
  }

  /** Nothing has changed, so a failure here does not replace the answer to the client. */
  private async recordRejection(definition: AuditDefinition, { request, requestId }: AuditContext): Promise<void> {
    try {
      await this.audit.record([rejectionEvent(definition, request)]);
    } catch (error: unknown) {
      this.logger.error(
        `A rejected action could not be recorded (${requestId}).`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
