import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { ServerResponse } from 'node:http';
import type { MovementData, PaymentMethod } from '../../../application/ports/out/reservations.port';
import { MovementsService } from '../../../application/use-cases/movements.service';
import type { MovementType } from '../../../domain/payments/balance';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto, IsResourceId } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { toBalanceResponse } from './reservation.dto';
import { Contract } from '../openapi/contract.decorator';

const types: MovementType[] = ['anticipo', 'pago_parcial', 'pago_completo', 'reembolso'];
const methods: PaymentMethod[] = ['efectivo', 'tarjeta', 'transferencia', 'otro'];

export class CreateMovementDto {
  @IsIn(types)
  type!: MovementType;

  @IsString()
  @Matches(/^\d{1,11}(\.\d{1,2})?$/, {
    message: 'amountUsd debe ser un texto decimal con hasta 11 enteros y 2 decimales.',
  })
  amountUsd!: string;

  @IsIn(methods)
  method!: PaymentMethod;

  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  reference?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  reason?: string | null;
}

export class MovementParamsDto extends IdParamsDto {
  @IsResourceId()
  movementId!: string;
}

@Controller('reservas/:id/movimientos')
@Roles('administrador', 'recepcionista')
export class MovementsController {
  constructor(private readonly movements: MovementsService) {}

  /** The service only lets administrators register refunds (RF-053). */
  @Post()
  @Contract(
    'Registra un pago o un reembolso ya realizado',
    { 201: 'MovimientoCreado' },
    { errors: [403, 409, 422], description: 'Solo un administrador puede registrar reembolsos.' },
  )
  @Audited({
    action: (body) =>
      (body as { type?: unknown } | undefined)?.type === 'reembolso' ? 'registrar_reembolso' : 'registrar_pago',
    resource: 'reserva',
  })
  async create(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() { type, amountUsd, method, reference, reason }: CreateMovementDto,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const { movement, balance } = await this.movements.register(staff, id, {
      type,
      amountUsd,
      method,
      reference: reference ?? null,
      reason: reason ?? null,
    });
    response.setHeader('Location', `/api/v1/reservas/${id}/movimientos/${movement.id}`);
    return { ...toMovementResponse(movement), saldo: toBalanceResponse(balance) };
  }

  @Get()
  @Contract('Lista los movimientos de una reserva y su saldo', { 200: 'PaginaMovimientos' })
  async list(@Param() { id }: IdParamsDto, @Query() query: InventoryPageDto) {
    const collection = `movements:${id}`;
    const { movements, balance } = await this.movements.list(id, readPage(query, collection));
    return {
      ...toPage(movements.map(toMovementResponse), query.limit, collection),
      saldo: toBalanceResponse(balance),
    };
  }

  @Get(':movementId')
  @Contract('Consulta un movimiento', { 200: 'Movimiento' })
  async get(@Param() { id, movementId }: MovementParamsDto) {
    return toMovementResponse(await this.movements.get(id, movementId));
  }
}

function toMovementResponse(movement: MovementData) {
  return { ...movement, currency: 'USD' };
}
