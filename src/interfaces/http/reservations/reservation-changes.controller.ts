import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { ReservationChangesService } from '../../../application/use-cases/reservation-changes.service';
import type { ChangeOutcome } from '../../../application/use-cases/reservation-changes.service';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { readPage, toPage } from '../inventory/inventory-page.dto';
import {
  AssignRoomDto,
  CancelReservationDto,
  ChangeRequestListDto,
  toReservationChange,
  UpdateReservationDto,
} from './reservation-change.dto';
import { toReservationResponse } from './reservation.dto';

@Controller()
@Roles('administrador')
export class ReservationChangesController {
  constructor(private readonly changes: ReservationChangesService) {}

  @Put('reservas/:id/habitacion')
  @Roles('administrador', 'recepcionista')
  async assignRoom(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() { roomId }: AssignRoomDto,
  ) {
    return toReservationResponse(await this.changes.assignRoom(staff, id, roomId));
  }

  @Patch('reservas/:id')
  @Roles('administrador', 'recepcionista')
  async modify(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: UpdateReservationDto,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const outcome = await this.changes.modify(staff, id, toReservationChange(body));
    if (outcome.kind === 'pending') {
      response.statusCode = 201;
      response.setHeader('Location', `/api/v1/solicitudes-de-cambio/${outcome.request.id}`);
    }
    return toOutcomeResponse(outcome);
  }

  @Post('reservas/:id/cancelar')
  @HttpCode(200)
  async cancel(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: CancelReservationDto,
  ) {
    return toReservationResponse(await this.changes.cancel(staff, id, body.reason ?? null));
  }

  @Get('solicitudes-de-cambio')
  async list(@Query() query: ChangeRequestListDto) {
    const collection = `change-requests:${query.status ?? ''}`;
    const rows = await this.changes.listChangeRequests({ ...readPage(query, collection), status: query.status });
    return toPage(rows, query.limit, collection);
  }

  @Get('solicitudes-de-cambio/:id')
  @Roles('administrador', 'recepcionista')
  get(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff) {
    return this.changes.getChangeRequest(staff, id);
  }

  @Post('solicitudes-de-cambio/:id/aprobar')
  @HttpCode(200)
  async approve(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff) {
    return toOutcomeResponse(await this.changes.approve(staff, id));
  }

  @Post('solicitudes-de-cambio/:id/rechazar')
  @HttpCode(200)
  reject(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff) {
    return this.changes.reject(staff, id);
  }
}

function toOutcomeResponse(outcome: ChangeOutcome) {
  switch (outcome.kind) {
    case 'updated':
      return { resultado: 'reserva_actualizada', reserva: toReservationResponse(outcome.reservation) };
    case 'pending':
      return { resultado: 'cambio_pendiente', solicitudDeCambio: outcome.request };
    case 'waitlisted':
      return {
        resultado: 'reserva_cancelada_y_en_espera',
        reserva: toReservationResponse(outcome.reservation),
        solicitudEnEspera: outcome.request,
      };
  }
}
