import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { ReservationsService } from '../../../application/use-cases/reservations.service';
import type { ReservationOutcome } from '../../../application/use-cases/reservations.service';
import { Audited, AuditedList } from '../../../infrastructure/audit/audited.decorator';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { ReservationListDto, ReservationSearchDto } from './reservation-change.dto';
import { CreateReservationDto, toReservationRequest, toReservationResponse } from './reservation.dto';
import { Contract } from '../openapi/contract.decorator';

const INCLUDED_LIMITS = 'Los límites de fechas se incluyen.';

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
  @Contract('Lista las reservas', { 200: 'PaginaReservas' }, { description: INCLUDED_LIMITS })
  @AuditedList('reserva')
  list(@Query() query: ReservationListDto) {
    return this.pageOf(query);
  }

  /** RF-077. Not a `GET`, because names and identity documents must not be part of an address (RNF-007). */
  @Post('reservas/busquedas')
  @Contract(
    'Busca reservas por huésped o habitación',
    { 200: 'PaginaReservas' },
    {
      description: `Cada palabra de \`text\` debe estar en el nombre o el documento del titular, o ser el número de la habitación. ${INCLUDED_LIMITS}`,
    },
  )
  @AuditedList('reserva')
  @HttpCode(200)
  search(@Body() body: ReservationSearchDto) {
    return this.pageOf(body, body.text);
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

  private async pageOf(query: ReservationListDto, text?: string) {
    const { status, arrivalFrom, arrivalTo, departureFrom, departureTo } = query;
    const filters = { status, arrivalFrom, arrivalTo, departureFrom, departureTo };
    // The cursor can be read by anybody who sees it, so it has a digest instead of the text.
    const digest = text === undefined ? [] : [createHash('sha256').update(text).digest('base64url')];
    const collection = ['reservations', ...Object.values(filters).map((value) => value ?? ''), ...digest].join(':');
    const rows = await this.reservations.listReservations({ ...readPage(query, collection), ...filters, text });
    return toPage(rows.map(toReservationResponse), query.limit, collection);
  }
}
