import { Controller, Get, Inject, Query } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { AUDIT_PORT, auditActions, auditOutcomes, auditResources } from '../../../application/ports/out/audit.port';
import type { AuditAction, AuditOutcome, AuditPort, AuditResource } from '../../../application/ports/out/audit.port';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IsCalendarDate } from '../calendar-date.dto';
import { IsResourceId } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { IfPresent } from '../reservations/if-present';
import { Contract } from '../openapi/contract.decorator';

export class AuditListDto extends InventoryPageDto {
  @IfPresent()
  @IsCalendarDate()
  from?: string;

  @IfPresent()
  @IsCalendarDate()
  to?: string;

  @IfPresent()
  @IsIn(auditActions)
  action?: AuditAction;

  @IfPresent()
  @IsIn(auditOutcomes)
  outcome?: AuditOutcome;

  @IfPresent()
  @IsResourceId()
  accountId?: string;

  @IfPresent()
  @IsIn(auditResources)
  resourceType?: AuditResource;

  @IfPresent()
  @IsResourceId()
  resourceId?: string;
}

/** RF-073: read only, and only for administrators. */
@Controller('auditoria/eventos')
@Roles('administrador')
export class AuditController {
  constructor(@Inject(AUDIT_PORT) private readonly audit: AuditPort) {}

  @Get()
  @Contract('Lista los eventos de auditoría, primero los más recientes', { 200: 'PaginaEventosAuditoria' })
  async list(@Query() query: AuditListDto) {
    const { from, to, action, outcome, accountId, resourceType, resourceId } = query;
    const filters = { from, to, action, outcome, accountId, resourceType, resourceId };
    const collection = `audit:${Object.values(filters)
      .map((value) => value ?? '')
      .join(':')}`;
    return toPage(await this.audit.list({ ...filters, ...readPage(query, collection) }), query.limit, collection);
  }
}
