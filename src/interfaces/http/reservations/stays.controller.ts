import { Body, Controller, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { StaysService } from '../../../application/use-cases/stays.service';
import type { StayOutcome } from '../../../application/use-cases/stays.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { toBalanceResponse, toReservationResponse } from './reservation.dto';
import { CheckInDto, CheckOutDto, toGuestChanges, UpdateGuestDto } from './stay.dto';
import { Contract } from '../openapi/contract.decorator';

@Controller('reservas/:id')
@Roles('administrador', 'recepcionista')
export class StaysController {
  constructor(private readonly stays: StaysService) {}

  @Post('check-in')
  @Contract('Registra la entrada', { 200: 'Entrada' }, { errors: [409] })
  @Audited({ action: 'registrar_check_in', resource: 'reserva' })
  @HttpCode(200)
  async checkIn(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff, @Body() body: CheckInDto) {
    return toStayResponse(await this.stays.checkIn(staff, id, body.anticipado ?? false));
  }

  @Post('check-out')
  @Contract('Registra la salida', { 200: 'Salida' }, { errors: [409] })
  @Audited({ action: 'registrar_check_out', resource: 'reserva' })
  @HttpCode(200)
  async checkOut(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff, @Body() body: CheckOutDto) {
    const { balance, ...outcome } = await this.stays.checkOut(staff, id, body.operationalState);
    return { ...toStayResponse(outcome), saldo: toBalanceResponse(balance) };
  }

  @Post('confirmar-ausencia')
  @Contract('Confirma que el huésped no se presentó', { 200: 'Reserva' }, { errors: [409] })
  @Audited({ action: 'confirmar_ausencia', resource: 'reserva' })
  @HttpCode(200)
  async confirmNoShow(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff) {
    return toReservationResponse(await this.stays.confirmNoShow(staff, id));
  }

  @Patch('huesped')
  @Contract('Corrige los datos del huésped', { 200: 'Reserva' }, { errors: [409] })
  @Audited({ action: 'corregir_huesped', resource: 'reserva', fields: true })
  async updateGuest(@Param() { id }: IdParamsDto, @Body() body: UpdateGuestDto) {
    return toReservationResponse(await this.stays.updateGuest(id, toGuestChanges(body)));
  }
}

function toStayResponse({ reservation, room }: StayOutcome) {
  return { reserva: toReservationResponse(reservation), habitacion: room };
}
