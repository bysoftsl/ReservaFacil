import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { calculateBalance, rejectMovement } from '../../domain/payments/balance';
import type { Balance, MovementRejection } from '../../domain/payments/balance';
import { fromCents, toCents } from '../../domain/pricing/base-amount';
import type { InventoryPageRequest } from '../ports/out/inventory.port';
import { RESERVATIONS_PORT } from '../ports/out/reservations.port';
import type { MovementData, ReservationsPort } from '../ports/out/reservations.port';
import { requireReservation } from './reservation-records';
import type { Staff } from './reservation-records';

export type NewMovement = Pick<MovementData, 'type' | 'amountUsd' | 'method' | 'reference' | 'reason'>;

const rejectionMessages: Record<MovementRejection, string> = {
  state_not_allowed: 'No se registran pagos de una reserva cancelada o con ausencia confirmada.',
  deposit_after_check_in: 'Un anticipo solo se registra antes del check-in.',
  exceeds_pending: 'El pago supera el importe pendiente.',
  not_the_pending_amount: 'Un pago completo debe ser igual al importe pendiente.',
  exceeds_net_paid: 'El reembolso supera lo pagado que aun no se ha reembolsado.',
};

/** RF-050 to RF-054. Registering a movement neither charges nor refunds money. */
@Injectable()
export class MovementsService {
  constructor(@Inject(RESERVATIONS_PORT) private readonly reservations: ReservationsPort) {}

  async register(
    staff: Staff,
    reservationId: string,
    movement: NewMovement,
  ): Promise<{ movement: MovementData; balance: Balance }> {
    const { type, method, reference, reason } = movement;
    if (type === 'reembolso' && staff.role !== 'administrador') throw new ForbiddenException();
    if (type === 'reembolso' && reason === null) {
      throw new UnprocessableEntityException('Un reembolso necesita un motivo.');
    }
    const cents = toCents(movement.amountUsd);
    if (cents === 0n) throw new UnprocessableEntityException('El importe debe ser mayor que cero.');
    if (method === 'tarjeta' && [reference, reason].some((text) => text !== null && hasCardNumber(text))) {
      throw new UnprocessableEntityException('No se pueden guardar numeros de tarjeta.');
    }
    const amountUsd = fromCents(cents);

    return this.reservations.transaction(async (tx) => {
      const { status, totalUsd } = await requireReservation(tx, reservationId);
      const before = calculateBalance(status, totalUsd, await tx.movementTotals(reservationId));
      const rejection = rejectMovement(type, amountUsd, status, before);
      if (rejection !== null) throw new ConflictException(rejectionMessages[rejection]);
      const created = await tx.createMovement({
        reservationId,
        type,
        amountUsd,
        method,
        reference,
        reason,
        recordedBy: staff.id,
        recordedAt: new Date().toISOString(),
      });
      return {
        movement: created,
        balance: calculateBalance(status, totalUsd, await tx.movementTotals(reservationId)),
      };
    });
  }

  async list(
    reservationId: string,
    page: InventoryPageRequest,
  ): Promise<{ movements: MovementData[]; balance: Balance }> {
    const reservation = await this.reservations.findReservation(reservationId);
    if (reservation === null) throw new NotFoundException('Reserva no encontrada.');
    const totals = await this.reservations.movementTotals(reservationId);
    return {
      movements: await this.reservations.listMovements(reservationId, page),
      balance: calculateBalance(reservation.status, reservation.totalUsd, totals),
    };
  }

  async get(reservationId: string, id: string): Promise<MovementData> {
    const movement = await this.reservations.findMovement(reservationId, id);
    if (movement === null) throw new NotFoundException('Movimiento no encontrado.');
    return movement;
  }
}

/** Finds 13 to 19 digits, maybe in groups, that pass the check digit of payment cards. */
function hasCardNumber(text: string): boolean {
  return (text.match(/\d(?:[ -]?\d){12,18}/g) ?? []).some((candidate) => {
    const digits = [...candidate.replace(/\D/g, '')].reverse().map(Number);
    const sum = digits.reduce((total, digit, index) => {
      const value = index % 2 === 0 ? digit : digit * 2;
      return total + (value > 9 ? value - 9 : value);
    }, 0);
    return sum % 10 === 0;
  });
}
