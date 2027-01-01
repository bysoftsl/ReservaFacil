import { Controller, Get, Query } from '@nestjs/common';
import { IsIn } from 'class-validator';
import type { NoticeState, NoticeType } from '../../../application/ports/out/notices.port';
import { NoticesService } from '../../../application/use-cases/notices.service';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { IfPresent } from '../reservations/if-present';
import { Contract } from '../openapi/contract.decorator';

const noticeTypes: NoticeType[] = ['disponibilidad', 'salida_tardia', 'posible_ausencia'];
const noticeStates: NoticeState[] = ['vigente', 'cerrado'];

export class NoticeListDto extends InventoryPageDto {
  @IfPresent()
  @IsIn(noticeTypes)
  type?: NoticeType;

  @IfPresent()
  @IsIn(noticeStates)
  status?: NoticeState;
}

/** RF-038: read only. The notices are opened and closed by NoticesJob. */
@Controller('avisos')
@Roles('administrador', 'recepcionista')
export class NoticesController {
  constructor(private readonly notices: NoticesService) {}

  @Get()
  @Contract('Lista los avisos', { 200: 'PaginaAvisos' })
  async list(@Query() query: NoticeListDto) {
    const { type, status } = query;
    const collection = `notices:${type ?? ''}:${status ?? ''}`;
    return toPage(await this.notices.list({ ...readPage(query, collection), type, status }), query.limit, collection);
  }
}
