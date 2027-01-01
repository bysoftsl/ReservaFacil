import { Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { IsIn } from 'class-validator';
import type { ServerResponse } from 'node:http';
import type { WaitlistState } from '../../../application/ports/out/reservations.port';
import { WaitlistService } from '../../../application/use-cases/waitlist.service';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { IfPresent } from './if-present';
import { toReservationResponse } from './reservation.dto';

const waitlistStates: WaitlistState[] = ['en_espera', 'confirmada', 'vencida', 'retirada'];

export class WaitlistListDto extends InventoryPageDto {
  @IfPresent()
  @IsIn(waitlistStates)
  status?: WaitlistState;
}

@Controller('solicitudes-en-espera')
@Roles('administrador', 'recepcionista')
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Get()
  async list(@Query() query: WaitlistListDto) {
    const collection = `waitlist:${query.status ?? ''}`;
    const rows = await this.waitlist.list({ ...readPage(query, collection), status: query.status });
    return toPage(rows, query.limit, collection);
  }

  @Get(':id')
  get(@Param() { id }: IdParamsDto) {
    return this.waitlist.get(id);
  }

  @Post(':id/confirmar')
  async confirm(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const reservation = await this.waitlist.confirm(staff, id);
    response.setHeader('Location', `/api/v1/reservas/${reservation.id}`);
    return toReservationResponse(reservation);
  }

  @Post(':id/retirar')
  @HttpCode(200)
  withdraw(@Param() { id }: IdParamsDto) {
    return this.waitlist.withdraw(id);
  }
}
