import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ServerResponse } from 'node:http';
import { AUDIT_PORT } from '../../application/ports/out/audit.port';
import type { AuditPort } from '../../application/ports/out/audit.port';
import { ensureRequestId } from '../../interfaces/http/request-id.interceptor';
import { RolesGuard } from '../auth/auth.guards';
import { auditContext, rejectionEvent } from './audit-context';
import type { AuditedRequest } from './audit-context';
import { AUDITED } from './audited.decorator';
import type { AuditDefinition } from './audited.decorator';

/** Guards run before the interceptors, so a denied role has to be recorded here. */
@Injectable()
export class AuditedRolesGuard implements CanActivate {
  private readonly logger = new Logger(AuditedRolesGuard.name);
  private readonly roles: RolesGuard;

  constructor(
    private readonly reflector: Reflector,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
  ) {
    this.roles = new RolesGuard(reflector);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      return this.roles.canActivate(context);
    } catch (error: unknown) {
      const definition = this.reflector.get<AuditDefinition | undefined>(AUDITED, context.getHandler());
      if (definition !== undefined && error instanceof ForbiddenException) await this.record(context, definition);
      throw error;
    }
  }

  private async record(context: ExecutionContext, definition: AuditDefinition): Promise<void> {
    const http = context.switchToHttp();
    const request = http.getRequest<AuditedRequest>();
    const requestId = ensureRequestId(http.getResponse<ServerResponse>());
    try {
      await auditContext.run({ requestId, request, definition, recorded: false }, () =>
        this.audit.record([rejectionEvent(definition, request)]),
      );
    } catch (error: unknown) {
      this.logger.error(
        `A denied action could not be recorded (${requestId}).`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
