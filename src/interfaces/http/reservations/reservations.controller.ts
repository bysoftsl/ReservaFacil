import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { ReservationsService } from '../../../application/use-cases/reservations.service';
import type { ReservationOutcome } from '../../../application/use-cases/reservations.service';
import { Audited, AuditedList } from '../../../infrastructure/audit/audited.decorator';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { ReservationListDto } from './reservation-change.dto';
import { CreateReservationDto, toReservationRequest, toReservationResponse } from './reservation.dto';
import { Contract } from '../openapi/contract.decorator';

@Controller()
@Roles('administrador', 'recepcionista')
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Post('reservas')
  @Contract(
    'Crea una reserva o, si no hay habitación, una solicitud en espera',
    { 201: 'ReservaCreada' },
    { errors: [404, 409, 422], description: 'Requiere `roomId` o `roomTypeId`, pero no ambos.' },
  )
  @Audited<ReservationOutcome>({
    action: 'crear_reserva',
    resource: 'reserva',
    describe: (outcome) => [
      outcome.confirmed
        ? { action: 'crear_reserva', resourceType: 'reserva', resourceId: outcome.reservation.id }
        : {
            action: 'crear_solicitud_en_espera',
            resourceType: 'solicitud_en_espera',
            resourceId: outcome.request.id,
          },
    ],
  })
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
  @Contract('Lista las reservas', { 200: 'PaginaReservas' })
  @AuditedList('reserva')
  async list(@Query() query: ReservationListDto) {
    const collection = `reservations:${query.status ?? ''}`;
    const rows = await this.reservations.listReservations({ ...readPage(query, collection), status: query.status });
    return toPage(rows.map(toReservationResponse), query.limit, collection);
  }

  @Get('reservas/:id')
  @Contract('Consulta una reserva', { 200: 'Reserva' })
  @Audited({ action: 'consultar_huesped', resource: 'reserva', query: true })
  async getReservation(@Param() { id }: IdParamsDto) {
    return toReservationResponse(await this.reservations.getReservation(id));
  }

  /** Every price accepted for the reservation; the last one is in force. */
  @Get('reservas/:id/importes')
  @Contract('Lista los cálculos de importe de una reserva; el último es el vigente', { 200: 'PaginaImportes' })
  async listPrices(@Param() { id }: IdParamsDto, @Query() query: InventoryPageDto) {
    const collection = `prices:${id}`;
    const rows = await this.reservations.listPrices(id, readPage(query, collection));
    const items = rows.map((price) => ({ ...price, currency: 'USD' }));
    return toPage(items, query.limit, collection);
  }
}
