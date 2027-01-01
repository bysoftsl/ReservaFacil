import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { calculateBaseAmount } from '../../domain/pricing/base-amount';
import { canAllocate } from '../../domain/reservation/allocation';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import { RESERVATIONS_PORT } from '../ports/out/reservations.port';
import type {
  GuestData,
  ReservationData,
  ReservationsPort,
  ReservationsTransaction,
  WaitlistRequestData,
} from '../ports/out/reservations.port';
import { RateProblemException } from '../rate-problem.exception';
import { validateStayDates } from './availability.service';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import type { StaffRole } from '../../domain/stay-state-machine';

export interface ReservationRequest {
  /** A specific room, or any room of a type. */
  option: { roomId: string } | { roomTypeId: string };
  arrival: string;
  departure: string;
  guests: number;
  guest: GuestData;
}

export type ReservationOutcome =
  { confirmed: true; reservation: ReservationData } | { confirmed: false; request: WaitlistRequestData };

@Injectable()
export class ReservationsService {
  constructor(
    @Inject(RESERVATIONS_PORT) private readonly reservations: ReservationsPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
    private readonly transitions: ChangeStayStateUseCase,
  ) {}

  async getReservation(id: string): Promise<ReservationData> {
    const reservation = await this.reservations.findReservation(id);
    if (reservation === null) throw new NotFoundException('Reserva no encontrada.');
    return reservation;
  }

  async getWaitlistRequest(id: string): Promise<WaitlistRequestData> {
    const request = await this.reservations.findWaitlistRequest(id);
    if (request === null) throw new NotFoundException('Solicitud en espera no encontrada.');
    return request;
  }

  /** Confirms the reservation or, only when there is no room for it, registers a waiting request (RF-030). */
  async create(role: StaffRole, { option, ...stay }: ReservationRequest): Promise<ReservationOutcome> {
    const today = this.calendar.today();
    validateStayDates(stay.arrival, stay.departure, today);

    return this.reservations.transaction(async (tx) => {
      const { roomTypeId, roomId, capacity } = await findOption(tx, option);
      if (stay.guests > capacity) {
        throw new UnprocessableEntityException('La cantidad de huespedes supera la capacidad de la opcion solicitada.');
      }

      const allocation = await tx.allocationOf(roomTypeId, today);
      if (!canAllocate({ ...allocation, stays: [...allocation.stays, { ...stay, roomId }] })) {
        const request = await tx.createWaitlistRequest({
          ...stay,
          roomTypeId,
          roomId,
          status: 'en_espera',
          requestedAt: new Date().toISOString(),
        });
        return { confirmed: false, request };
      }

      const rates = await tx.ratesOf(roomTypeId, stay.arrival, stay.departure);
      const price = calculateBaseAmount(stay.arrival, stay.departure, rates);
      if (!price.ok) throw new RateProblemException(roomTypeId, price.problems);

      const transition = this.transitions.execute(role, { action: 'confirm-reservation', reservation: null });
      if (!transition.ok || transition.changes.reservation === undefined) {
        throw new ConflictException('No se puede confirmar la reserva.');
      }
      const reservation = await tx.createReservation({
        ...stay,
        roomTypeId,
        roomId,
        status: transition.changes.reservation,
        baseAmountUsd: price.baseAmountUsd,
      });
      return { confirmed: true, reservation };
    });
  }
}

async function findOption(
  tx: ReservationsTransaction,
  option: ReservationRequest['option'],
): Promise<{ roomTypeId: string; roomId: string | null; capacity: number }> {
  if ('roomId' in option) {
    const room = await tx.findRoom(option.roomId);
    if (room === null) throw new NotFoundException('Habitacion no encontrada.');
    if (!room.active) throw new ConflictException('La habitacion esta desactivada.');
    return { roomTypeId: room.roomTypeId, roomId: room.id, capacity: room.capacity };
  }
  const type = await tx.findRoomType(option.roomTypeId);
  if (type === null) throw new NotFoundException('Tipo de habitacion no encontrado.');
  if (!type.active) throw new ConflictException('El tipo de habitacion esta desactivado.');
  return { roomTypeId: type.id, roomId: null, capacity: type.maxCapacity };
}
