import { ConflictException, NotFoundException } from '@nestjs/common';
import { ReservationState } from '../../domain/stay-state-machine';
import type { StaffRole } from '../../domain/stay-state-machine';
import type {
  ChangeRequestData,
  GuestData,
  ReservationData,
  ReservationsTransaction,
  StayOption,
} from '../ports/out/reservations.port';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { priceOf } from './reservation-option';

export interface Staff {
  readonly id: string;
  readonly role: StaffRole;
}

export async function requireReservation(tx: ReservationsTransaction, id: string): Promise<ReservationData> {
  const reservation = await tx.findReservation(id);
  if (reservation === null) throw new NotFoundException('Reserva no encontrada.');
  return reservation;
}

export function requireConfirmed(reservation: ReservationData): void {
  if (reservation.status !== ReservationState.Confirmed) {
    throw new ConflictException('La reserva no esta confirmada.');
  }
}

export function resolveChange(
  tx: ReservationsTransaction,
  staff: Staff,
  requestId: string,
  status: ChangeRequestData['status'],
): Promise<ChangeRequestData> {
  return tx.resolveChangeRequest(requestId, { status, resolvedBy: staff.id, resolvedAt: new Date().toISOString() });
}

/** PA-004: a pending change no longer applies once its reservation has changed. */
export async function annulPendingChange(
  tx: ReservationsTransaction,
  staff: Staff,
  reservationId: string,
): Promise<void> {
  const pending = await tx.findPendingChangeRequest(reservationId);
  if (pending !== null) await resolveChange(tx, staff, pending.id, 'anulada');
}

/** Saves a confirmed reservation with the rates in force. The availability must have been checked in `tx`. */
export async function confirmStay(
  tx: ReservationsTransaction,
  transitions: ChangeStayStateUseCase,
  role: StaffRole,
  { arrival, departure, guests, roomTypeId, roomId, guest }: StayOption & { guest: GuestData },
): Promise<ReservationData> {
  const stay = { arrival, departure, guests, roomTypeId, roomId, guest };
  const price = await priceOf(tx, stay);
  const transition = transitions.execute(role, { action: 'confirm-reservation', reservation: null });
  if (!transition.ok || transition.changes.reservation === undefined) {
    throw new ConflictException('No se puede confirmar la reserva.');
  }
  const reservation = await tx.createReservation({
    ...stay,
    status: transition.changes.reservation,
    baseAmountUsd: price.baseAmountUsd,
    totalUsd: price.totalUsd,
    cancellationReason: null,
    checkedInAt: null,
    checkedOutAt: null,
  });
  await tx.addPrice(reservation.id, price);
  return reservation;
}
