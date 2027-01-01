import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { ReservationChangesService } from '../../../application/use-cases/reservation-changes.service';
import type { ChangeOutcome } from '../../../application/use-cases/reservation-changes.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import type { AuditEntry } from '../../../infrastructure/audit/audited.decorator';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { readPage, toPage } from '../inventory/inventory-page.dto';
import {
  ApproveChangeDto,
  AssignRoomDto,
  CancelReservationDto,
  ChangeRequestListDto,
  toReservationChange,
  UpdateReservationDto,
} from './reservation-change.dto';
import { toReservationResponse } from './reservation.dto';
import { Contract } from '../openapi/contract.decorator';

@Controller()
@Roles('administrador')
export class ReservationChangesController {
  constructor(private readonly changes: ReservationChangesService) {}

  @Put('reservas/:id/habitacion')
  @Contract('Asigna una habitación a una reserva por tipo', { 200: 'Reserva' }, { errors: [409, 422] })
  @Audited({ action: 'asignar_habitacion', resource: 'reserva' })
  @Roles('administrador', 'recepcionista')
  async assignRoom(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() { roomId }: AssignRoomDto,
  ) {
    return toReservationResponse(await this.changes.assignRoom(staff, id, roomId));
  }

  @Patch('reservas/:id')
  @Contract(
    'Modifica una reserva o, si no hay disponibilidad, propone el cambio',
    { 200: 'ResultadoCambio', 201: 'CambioPendiente' },
    {
      errors: [409, 422],
      description:
        'Sin disponibilidad, la petición de un recepcionista queda pendiente de aprobación (`201`), y la de un administrador cancela la reserva y crea una solicitud en espera solo si envía `cancelarSinDisponibilidad: true`; si no, responde `409` con el tipo `cancelacion-sin-autorizar`.',
    },
  )
  @Audited({ action: 'modificar_reserva', resource: 'reserva', fields: true, describe: describeChange })
  @Roles('administrador', 'recepcionista')
  async modify(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: UpdateReservationDto,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const outcome = await this.changes.modify(staff, id, toReservationChange(body), body.cancelarSinDisponibilidad);
    if (outcome.kind === 'pending') {
      response.statusCode = 201;
      response.setHeader('Location', `/api/v1/solicitudes-de-cambio/${outcome.request.id}`);
    }
    return toOutcomeResponse(outcome);
  }

  @Post('reservas/:id/cancelar')
  @Contract('Cancela una reserva confirmada', { 200: 'Reserva' }, { errors: [409] })
  @Audited({ action: 'cancelar_reserva', resource: 'reserva' })
  @HttpCode(200)
  async cancel(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: CancelReservationDto,
  ) {
    return toReservationResponse(await this.changes.cancel(staff, id, body.reason ?? null));
  }

  @Get('solicitudes-de-cambio')
  @Contract('Lista las solicitudes de cambio', { 200: 'PaginaSolicitudesDeCambio' })
  async list(@Query() query: ChangeRequestListDto) {
    const collection = `change-requests:${query.status ?? ''}`;
    const rows = await this.changes.listChangeRequests({ ...readPage(query, collection), status: query.status });
    return toPage(rows, query.limit, collection);
  }

  @Get('solicitudes-de-cambio/:id')
  @Contract(
    'Consulta una solicitud de cambio',
    { 200: 'SolicitudDeCambio' },
    { errors: [403], description: 'Un recepcionista solo puede ver las que ha creado.' },
  )
  @Roles('administrador', 'recepcionista')
  get(@Param() { id }: IdParamsDto, @CurrentStaff() staff: AuthenticatedStaff) {
    return this.changes.getChangeRequest(staff, id);
  }

  @Post('solicitudes-de-cambio/:id/aprobar')
  @Contract(
    'Aprueba un cambio pendiente',
    { 200: 'ResultadoCambio' },
    {
      errors: [409, 422],
      description:
        'Si sigue sin disponibilidad, cancela la reserva y crea una solicitud en espera solo con `cancelarSinDisponibilidad: true`; si no, responde `409` con el tipo `cancelacion-sin-autorizar`.',
    },
  )
  @Audited<ChangeOutcome>({
    action: 'aprobar_cambio',
    resource: 'solicitud_de_cambio',
    describe: (outcome, id) => [
      { action: 'aprobar_cambio', resourceType: 'solicitud_de_cambio', resourceId: id },
      ...describeChange(outcome),
    ],
  })
  @HttpCode(200)
  async approve(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: ApproveChangeDto,
  ) {
    return toOutcomeResponse(await this.changes.approve(staff, id, body.cancelarSinDisponibilidad));
  }

  @Post('solicitudes-de-cambio/:id/rechazar')
  @Contract('Rechaza un cambio pendiente', { 200: 'SolicitudDeCambio' }, { errors: [409] })
  @Audited({ action: 'rechazar_cambio', resource: 'solicitud_de_cambio' })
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

/** What a change did to the reservation, which may have been cancelled instead (RF-034, RF-035). */
function describeChange(outcome: ChangeOutcome): AuditEntry[] {
  switch (outcome.kind) {
    case 'updated':
      return [{ action: 'modificar_reserva', resourceType: 'reserva', resourceId: outcome.reservation.id }];
    case 'pending':
      return [{ action: 'solicitar_cambio', resourceType: 'reserva', resourceId: outcome.request.reservationId }];
    case 'waitlisted':
      return [
        { action: 'cancelar_reserva', resourceType: 'reserva', resourceId: outcome.reservation.id },
        {
          action: 'crear_solicitud_en_espera',
          resourceType: 'solicitud_en_espera',
          resourceId: outcome.request.id,
        },
      ];
  }
}
