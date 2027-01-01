import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ReservationState } from '../../domain/stay-state-machine';
import type { StaffRole } from '../../domain/stay-state-machine';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import { RESERVATIONS_PORT } from '../ports/out/reservations.port';
import type {
  ChangeRequestData,
  ChangeRequestQuery,
  ReservationData,
  ReservationsPort,
  ReservationsTransaction,
  StayOption,
  WaitlistRequestData,
} from '../ports/out/reservations.port';
import { validateStayLength } from './availability.service';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { isAvailable, priceOf, resolveRoom } from './reservation-option';
import type { RequestedRoom } from './reservation-option';

export interface Staff {
  readonly id: string;
  readonly role: StaffRole;
}

export interface ReservationChange {
  arrival?: string;
  departure?: string;
  guests?: number;
  /** When omitted, the current type and room are kept. */
  room?: RequestedRoom;
}

export type ChangeOutcome =
  | { kind: 'updated'; reservation: ReservationData }
  | { kind: 'pending'; request: ChangeRequestData }
  | { kind: 'waitlisted'; reservation: ReservationData; request: WaitlistRequestData };

@Injectable()
export class ReservationChangesService {
  constructor(
    @Inject(RESERVATIONS_PORT) private readonly reservations: ReservationsPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
    private readonly transitions: ChangeStayStateUseCase,
  ) {}

  /** RF-021: gives a room of its type to a reservation that has none. */
  assignRoom(staff: Staff, id: string, roomId: string): Promise<ReservationData> {
    return this.reservations.transaction(async (tx) => {
      const reservation = await requireReservation(tx, id);
      requireConfirmed(reservation);
      if (reservation.roomId !== null) throw new ConflictException('La reserva ya tiene una habitacion asignada.');
      const resolved = await resolveRoom(tx, { roomId }, reservation.guests);
      if (resolved.roomTypeId !== reservation.roomTypeId) {
        throw new UnprocessableEntityException('La habitacion no es del tipo reservado.');
      }
      const option = { ...optionOf(reservation), roomId };
      if (!(await isAvailable(tx, option, this.calendar.today(), id))) {
        throw new ConflictException('La habitacion no esta disponible para esta reserva.');
      }
      await this.annulPendingRequest(tx, staff, id);
      return tx.updateReservation(id, { roomId });
    });
  }

  /**
   * RF-029, RF-032 and RF-035: applies the change if there is a room for it. Otherwise reception asks for approval and
   * an administrator moves the reservation to the waiting list.
   */
  modify(staff: Staff, id: string, change: ReservationChange): Promise<ChangeOutcome> {
    return this.reservations.transaction(async (tx) => {
      const reservation = await requireReservation(tx, id);
      const inStay = reservation.status === ReservationState.InStay;
      if (!inStay) requireConfirmed(reservation);

      const current = optionOf(reservation);
      const { room, ...stay } = change;
      const option: StayOption = { ...current, ...stay };
      if (inStay && (room !== undefined || !sameStay({ ...option, departure: current.departure }, current))) {
        throw new ConflictException('Con el huesped alojado solo se puede cambiar la fecha de salida.');
      }
      if (room !== undefined || option.guests !== current.guests) {
        Object.assign(option, await resolveRoom(tx, room ?? requestedRoomOf(current), option.guests));
      }
      this.validateDates(option, current);

      if (await isAvailable(tx, option, this.calendar.today(), id)) {
        return { kind: 'updated', reservation: await this.applyOption(tx, staff, reservation, option) };
      }
      if (inStay) throw new ConflictException('No hay disponibilidad para cambiar la fecha de salida.');
      if (staff.role === 'administrador') return this.moveToWaitlist(tx, staff, reservation, option);

      if ((await tx.findPendingChangeRequest(id)) !== null) {
        throw new ConflictException('La reserva ya tiene un cambio pendiente de aprobacion.');
      }
      const request = await tx.createChangeRequest({
        ...option,
        reservationId: id,
        status: 'pendiente',
        requestedBy: staff.id,
        requestedAt: new Date().toISOString(),
        resolvedBy: null,
        resolvedAt: null,
      });
      return { kind: 'pending', request };
    });
  }

  /** RF-033 and RF-034: the availability is checked again, because it may have changed since the request. */
  approve(staff: Staff, requestId: string): Promise<ChangeOutcome> {
    return this.reservations.transaction(async (tx) => {
      const request = await requirePendingRequest(tx, requestId);
      const reservation = await requireReservation(tx, request.reservationId);
      requireConfirmed(reservation);
      const option = optionOf(request);
      Object.assign(option, await resolveRoom(tx, requestedRoomOf(option), option.guests));
      this.validateDates(option, optionOf(reservation));

      await this.resolve(tx, staff, requestId, 'aprobada');
      return (await isAvailable(tx, option, this.calendar.today(), reservation.id))
        ? { kind: 'updated', reservation: await this.applyOption(tx, staff, reservation, option) }
        : this.moveToWaitlist(tx, staff, reservation, option);
    });
  }

  /** PA-004: the reservation stays as it was. */
  reject(staff: Staff, requestId: string): Promise<ChangeRequestData> {
    return this.reservations.transaction(async (tx) => {
      await requirePendingRequest(tx, requestId);
      return this.resolve(tx, staff, requestId, 'rechazada');
    });
  }

  cancel(staff: Staff, id: string, reason: string | null): Promise<ReservationData> {
    return this.reservations.transaction(async (tx) =>
      this.cancelReservation(tx, staff, await requireReservation(tx, id), reason),
    );
  }

  async getChangeRequest(staff: Staff, id: string): Promise<ChangeRequestData> {
    const request = await this.reservations.findChangeRequest(id);
    if (request === null) throw new NotFoundException('Solicitud de cambio no encontrada.');
    if (staff.role !== 'administrador' && request.requestedBy !== staff.id) throw new ForbiddenException();
    return request;
  }

  listChangeRequests(query: ChangeRequestQuery): Promise<ChangeRequestData[]> {
    return this.reservations.listChangeRequests(query);
  }

  private validateDates(option: StayOption, current: StayOption): void {
    const today = this.calendar.today();
    validateStayLength(option.arrival, option.departure);
    if (option.arrival !== current.arrival && option.arrival < today) {
      throw new UnprocessableEntityException('La fecha de entrada no puede ser pasada.');
    }
    if (option.departure !== current.departure && option.departure < today) {
      throw new UnprocessableEntityException('La fecha de salida no puede ser pasada.');
    }
  }

  private async applyOption(
    tx: ReservationsTransaction,
    staff: Staff,
    reservation: ReservationData,
    option: StayOption,
  ): Promise<ReservationData> {
    const repriced =
      option.arrival !== reservation.arrival ||
      option.departure !== reservation.departure ||
      option.roomTypeId !== reservation.roomTypeId;
    const baseAmountUsd = repriced ? await priceOf(tx, option) : reservation.baseAmountUsd;
    await this.annulPendingRequest(tx, staff, reservation.id);
    return tx.updateReservation(reservation.id, { ...option, baseAmountUsd });
  }

  private async moveToWaitlist(
    tx: ReservationsTransaction,
    staff: Staff,
    reservation: ReservationData,
    option: StayOption,
  ): Promise<ChangeOutcome> {
    const cancelled = await this.cancelReservation(tx, staff, reservation, null);
    const request = await tx.createWaitlistRequest({
      ...option,
      guest: reservation.guest,
      originalReservationId: reservation.id,
      status: 'en_espera',
      requestedAt: new Date().toISOString(),
    });
    return { kind: 'waitlisted', reservation: cancelled, request };
  }

  private async cancelReservation(
    tx: ReservationsTransaction,
    staff: Staff,
    reservation: ReservationData,
    cancellationReason: string | null,
  ): Promise<ReservationData> {
    const result = this.transitions.execute(staff.role, { action: 'cancel', reservation: reservation.status });
    if (!result.ok) {
      if (result.reason === 'role_not_allowed') throw new ForbiddenException();
      throw new ConflictException('Solo se puede cancelar una reserva confirmada.');
    }
    await this.annulPendingRequest(tx, staff, reservation.id);
    return tx.updateReservation(reservation.id, { status: result.changes.reservation, cancellationReason });
  }

  private async annulPendingRequest(tx: ReservationsTransaction, staff: Staff, reservationId: string): Promise<void> {
    const pending = await tx.findPendingChangeRequest(reservationId);
    if (pending !== null) await this.resolve(tx, staff, pending.id, 'anulada');
  }

  private resolve(
    tx: ReservationsTransaction,
    staff: Staff,
    requestId: string,
    status: ChangeRequestData['status'],
  ): Promise<ChangeRequestData> {
    return tx.resolveChangeRequest(requestId, {
      status,
      resolvedBy: staff.id,
      resolvedAt: new Date().toISOString(),
    });
  }
}

function optionOf({ arrival, departure, guests, roomTypeId, roomId }: StayOption): StayOption {
  return { arrival, departure, guests, roomTypeId, roomId };
}

function requestedRoomOf({ roomTypeId, roomId }: StayOption): RequestedRoom {
  return roomId === null ? { roomTypeId } : { roomId };
}

function sameStay(a: StayOption, b: StayOption): boolean {
  return a.arrival === b.arrival && a.departure === b.departure && a.guests === b.guests;
}

function requireConfirmed(reservation: ReservationData): void {
  if (reservation.status !== ReservationState.Confirmed) {
    throw new ConflictException('La reserva no esta confirmada.');
  }
}

async function requireReservation(tx: ReservationsTransaction, id: string): Promise<ReservationData> {
  const reservation = await tx.findReservation(id);
  if (reservation === null) throw new NotFoundException('Reserva no encontrada.');
  return reservation;
}

async function requirePendingRequest(tx: ReservationsTransaction, id: string): Promise<ChangeRequestData> {
  const request = await tx.findChangeRequest(id);
  if (request === null) throw new NotFoundException('Solicitud de cambio no encontrada.');
  if (request.status !== 'pendiente') throw new ConflictException('La solicitud de cambio ya fue resuelta.');
  return request;
}
