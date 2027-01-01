import { Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { IsIn } from 'class-validator';
import type { ServerResponse } from 'node:http';
import type { ReservationData, WaitlistState } from '../../../application/ports/out/reservations.port';
import { WaitlistService } from '../../../application/use-cases/waitlist.service';
import { Audited, AuditedList } from '../../../infrastructure/audit/audited.decorator';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { IfPresent } from './if-present';
import { toReservationResponse } from './reservation.dto';
import { Contract } from '../openapi/contract.decorator';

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
  @Contract('Lista las solicitudes en espera', { 200: 'PaginaSolicitudesEnEspera' })
  @AuditedList('solicitud_en_espera')
  async list(@Query() query: WaitlistListDto) {
    const collection = `waitlist:${query.status ?? ''}`;
    const rows = await this.waitlist.list({ ...readPage(query, collection), status: query.status });
    return toPage(rows, query.limit, collection);
  }

  @Get(':id')
  @Contract('Consulta una solicitud en espera', { 200: 'SolicitudEnEspera' })
  @Audited({ action: 'consultar_huesped', resource: 'solicitud_en_espera', query: true })
  get(@Param() { id }: IdParamsDto) {
    return this.waitlist.get(id);
  }

  @Post(':id/confirmar')
  @Contract('Convierte una solicitud en espera en una reserva', { 201: 'Reserva' }, { errors: [409] })
  @Audited<ReservationData>({
    action: 'confirmar_solicitud_en_espera',
    resource: 'solicitud_en_espera',
    describe: (reservation, id) => [
      { action: 'confirmar_solicitud_en_espera', resourceType: 'solicitud_en_espera', resourceId: id },
      { action: 'crear_reserva', resourceType: 'reserva', resourceId: reservation.id },
    ],
  })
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
  @Contract('Retira una solicitud en espera', { 200: 'SolicitudEnEspera' }, { errors: [409] })
  @Audited({ action: 'retirar_solicitud_en_espera', resource: 'solicitud_en_espera' })
  @HttpCode(200)
  withdraw(@Param() { id }: IdParamsDto) {
    return this.waitlist.withdraw(id);
  }
}
