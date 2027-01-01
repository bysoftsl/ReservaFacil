import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { calculateBalance } from '../../domain/payments/balance';
import type { Balance } from '../../domain/payments/balance';
import { isCheckInOpen, isPossibleNoShow } from '../../domain/reservation/hotel-moment';
import { ReservationState } from '../../domain/stay-state-machine';
import type { RoomState } from '../../domain/stay-state-machine';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import type { RoomData } from '../ports/out/inventory.port';
import { RESERVATIONS_PORT } from '../ports/out/reservations.port';
import type {
  GuestData,
  ReservationData,
  ReservationsPort,
  ReservationsTransaction,
} from '../ports/out/reservations.port';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { annulPendingChange, requireConfirmed, requireReservation } from './reservation-records';
import type { Staff } from './reservation-records';

export interface StayOutcome {
  reservation: ReservationData;
  room: RoomData;
}

export interface CheckOutOutcome extends StayOutcome {
  /** A pending amount does not prevent the departure (PA-008). */
  balance: Balance;
}

@Injectable()
export class StaysService {
  constructor(
    @Inject(RESERVATIONS_PORT) private readonly reservations: ReservationsPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
    private readonly transitions: ChangeStayStateUseCase,
  ) {}

  /** RF-063, RF-066 and RF-067. `early` is the authorisation to check in before the normal time. */
  checkIn(staff: Staff, id: string, early: boolean): Promise<StayOutcome> {
    return this.reservations.transaction(async (tx) => {
      const reservation = await requireReservation(tx, id);
      requireConfirmed(reservation);
      const now = this.calendar.now();
      if (now.date !== reservation.arrival) {
        throw new ConflictException('Hoy no es la fecha de entrada: modifica primero las fechas de la reserva.');
      }
      if (!isCheckInOpen(reservation.arrival, now) && !early) {
        throw new ConflictException('La entrada es desde las 15:00; antes hay que autorizarla como anticipada.');
      }
      const room = await assignedRoom(tx, reservation);
      if (room === null) throw new ConflictException('La reserva no tiene una habitación asignada.');

      const result = this.transitions.execute(staff.role, {
        action: 'check-in',
        reservation: reservation.status,
        assignedRoom: room.operationalState,
      });
      if (!result.ok) throw new ConflictException('La habitación asignada no está lista para ocupar.');
      await annulPendingChange(tx, staff, id);
      return {
        reservation: await tx.updateReservation(id, {
          status: result.changes.reservation,
          checkedInAt: new Date().toISOString(),
        }),
        room: await tx.updateRoomState(room.id, requireRoomState(result.changes.room)),
      };
    });
  }

  /** RF-043 and RF-069: a finished reservation commits no nights, so the unused ones are free from now on. */
  checkOut(staff: Staff, id: string, target: RoomState): Promise<CheckOutOutcome> {
    return this.reservations.transaction(async (tx) => {
      const reservation = await requireReservation(tx, id);
      if (reservation.status !== ReservationState.InStay) {
        throw new ConflictException('La reserva no está en estancia.');
      }
      const room = await assignedRoom(tx, reservation);
      const result = this.transitions.execute(staff.role, {
        action: 'check-out',
        reservation: reservation.status,
        assignedRoom: room?.operationalState ?? null,
        target,
      });
      if (!result.ok || room === null) {
        throw new ConflictException('Al salir, la habitación solo puede quedar pendiente de limpieza o en limpieza.');
      }
      const finished = await tx.updateReservation(id, {
        status: result.changes.reservation,
        checkedOutAt: new Date().toISOString(),
      });
      return {
        reservation: finished,
        room: await tx.updateRoomState(room.id, requireRoomState(result.changes.room)),
        balance: calculateBalance(finished.status, finished.totalUsd, await tx.movementTotals(id)),
      };
    });
  }

  /** RF-072: releases the nights and leaves the room as it is. */
  confirmNoShow(staff: Staff, id: string): Promise<ReservationData> {
    return this.reservations.transaction(async (tx) => {
      const reservation = await requireReservation(tx, id);
      const result = this.transitions.execute(staff.role, {
        action: 'confirm-no-show',
        reservation: reservation.status,
      });
      if (!result.ok) throw new ConflictException('La reserva no está confirmada.');
      if (!isPossibleNoShow(reservation.arrival, this.calendar.now())) {
        throw new ConflictException('La ausencia se puede confirmar desde las 22:00 de la fecha de entrada.');
      }
      await annulPendingChange(tx, staff, id);
      return tx.updateReservation(id, { status: result.changes.reservation });
    });
  }

  updateGuest(id: string, changes: Partial<GuestData>): Promise<ReservationData> {
    return this.reservations.transaction(async (tx) => {
      const { status } = await requireReservation(tx, id);
      if (status !== ReservationState.Confirmed && status !== ReservationState.InStay) {
        throw new ConflictException('Solo se corrigen los datos del huésped en reservas confirmadas o en estancia.');
      }
      return tx.updateGuest(id, changes);
    });
  }
}

async function assignedRoom(tx: ReservationsTransaction, { roomId }: ReservationData): Promise<RoomData | null> {
  return roomId === null ? null : tx.findRoom(roomId);
}

function requireRoomState(state: RoomState | undefined): RoomState {
  if (state === undefined) throw new Error('The stay transition did not return a room state.');
  return state;
}
