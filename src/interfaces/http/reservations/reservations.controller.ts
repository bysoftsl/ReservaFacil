import { Body, Controller, Get, Param, Post, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import type { ReservationData } from '../../../application/ports/out/reservations.port';
import { ReservationsService } from '../../../application/use-cases/reservations.service';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { CreateReservationDto, toReservationRequest } from './reservation.dto';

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
      return { resultado: 'reserva_confirmada', ...toResponse(outcome.reservation) };
    }
    response.setHeader('Location', `/api/v1/solicitudes-en-espera/${outcome.request.id}`);
    return { resultado: 'solicitud_en_espera', ...outcome.request };
  }

  @Get('reservas/:id')
  async getReservation(@Param() { id }: IdParamsDto) {
    return toResponse(await this.reservations.getReservation(id));
  }

  @Get('solicitudes-en-espera/:id')
  getWaitlistRequest(@Param() { id }: IdParamsDto) {
    return this.reservations.getWaitlistRequest(id);
  }
}

function toResponse(reservation: ReservationData) {
  return { ...reservation, currency: 'USD' };
}
