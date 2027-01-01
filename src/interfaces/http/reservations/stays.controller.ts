import { Body, Controller, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { StaysService } from '../../../application/use-cases/stays.service';
import type { StayOutcome } from '../../../application/use-cases/stays.service';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { toBalanceResponse, toReservationResponse } from './reservation.dto';
import { CheckInDto, CheckOutDto, toGuestChanges, UpdateGuestDto } from './stay.dto';

@Controller('reservas/:id')
@Roles('administrador', 'recepcionista')
export class StaysController {
  constructor(private readonly stays: StaysService) {}

  @Post('check-in')
  @HttpCode(200)
  async checkIn(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff, @Body() body: CheckInDto) {
    return toStayResponse(await this.stays.checkIn(staff, id, body.anticipado ?? false));
  }

  @Post('check-out')
  @HttpCode(200)
  async checkOut(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff, @Body() body: CheckOutDto) {
    const { balance, ...outcome } = await this.stays.checkOut(staff, id, body.operationalState);
    return { ...toStayResponse(outcome), saldo: toBalanceResponse(balance) };
  }

  @Post('confirmar-ausencia')
  @HttpCode(200)
  async confirmNoShow(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff) {
    return toReservationResponse(await this.stays.confirmNoShow(staff, id));
  }

  @Patch('huesped')
  async updateGuest(@Param() { id }: IdParamsDto, @Body() body: UpdateGuestDto) {
    return toReservationResponse(await this.stays.updateGuest(id, toGuestChanges(body)));
  }
}

function toStayResponse({ reservation, room }: StayOutcome) {
  return { reserva: toReservationResponse(reservation), habitacion: room };
}
