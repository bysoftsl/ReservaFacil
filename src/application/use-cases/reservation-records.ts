import { ConflictException, NotFoundException } from '@nestjs/common';
import { ReservationState } from '../../domain/stay-state-machine';
import type { StaffRole } from '../../domain/stay-state-machine';
import type { ChangeRequestData, ReservationData, ReservationsTransaction } from '../ports/out/reservations.port';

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
