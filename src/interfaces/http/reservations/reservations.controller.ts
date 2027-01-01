import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { ReservationsService } from '../../../application/use-cases/reservations.service';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { readPage, toPage } from '../inventory/inventory-page.dto';
import { ReservationListDto } from './reservation-change.dto';
import { CreateReservationDto, toReservationRequest, toReservationResponse } from './reservation.dto';

@Controller()
@Roles('administrador', 'recepcionista')
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Post('reservas')
  async create(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: CreateReservationDto,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const outcome = await this.reservations.create(staff.role, toReservationRequest(body));
    if (outcome.confirmed) {
      response.setHeader('Location', `/api/v1/reservas/${outcome.reservation.id}`);
      return { resultado: 'reserva_confirmada', ...toReservationResponse(outcome.reservation) };
    }
    response.setHeader('Location', `/api/v1/solicitudes-en-espera/${outcome.request.id}`);
    return { resultado: 'solicitud_en_espera', ...outcome.request };
  }

  @Get('reservas')
  async list(@Query() query: ReservationListDto) {
    const collection = `reservations:${query.status ?? ''}`;
    const rows = await this.reservations.listReservations({ ...readPage(query, collection), status: query.status });
    return toPage(rows.map(toReservationResponse), query.limit, collection);
  }

  @Get('reservas/:id')
  async getReservation(@Param() { id }: IdParamsDto) {
    return toReservationResponse(await this.reservations.getReservation(id));
  }

  @Get('solicitudes-en-espera/:id')
  getWaitlistRequest(@Param() { id }: IdParamsDto) {
    return this.reservations.getWaitlistRequest(id);
  }
}
