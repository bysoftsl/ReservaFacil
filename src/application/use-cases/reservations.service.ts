import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import type { InventoryPageRequest } from '../ports/out/inventory.port';
import { RESERVATIONS_PORT } from '../ports/out/reservations.port';
import type {
  GuestData,
  PriceVersionData,
  ReservationData,
  ReservationQuery,
  ReservationsPort,
  WaitlistRequestData,
} from '../ports/out/reservations.port';
import { validateStayDates } from './availability.service';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { isAvailable, resolveRoom } from './reservation-option';
import type { RequestedRoom } from './reservation-option';
import { confirmStay } from './reservation-records';
import type { StaffRole } from '../../domain/stay-state-machine';

export interface ReservationRequest {
  option: RequestedRoom;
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

  listReservations(query: ReservationQuery): Promise<ReservationData[]> {
    return this.reservations.listReservations(query);
  }

  async getReservation(id: string): Promise<ReservationData> {
    const reservation = await this.reservations.findReservation(id);
    if (reservation === null) throw new NotFoundException('Reserva no encontrada.');
    return reservation;
  }

  async listPrices(id: string, page: InventoryPageRequest): Promise<PriceVersionData[]> {
    await this.getReservation(id);
    return this.reservations.listPrices(id, page);
  }

  /** Confirms the reservation or, only when there is no room for it, registers a waiting request (RF-030). */
  async create(role: StaffRole, { option: room, ...stay }: ReservationRequest): Promise<ReservationOutcome> {
    const now = this.calendar.now();
    validateStayDates(stay.arrival, stay.departure, now.date);

    return this.reservations.transaction(async (tx) => {
      const option = { ...stay, ...(await resolveRoom(tx, room, stay.guests)) };
      if (!(await isAvailable(tx, option, now))) {
        const request = await tx.createWaitlistRequest({
          ...option,
          status: 'en_espera',
          requestedAt: new Date().toISOString(),
          originalReservationId: null,
          confirmedReservationId: null,
        });
        return { confirmed: false, request };
      }

      const reservation = await confirmStay(tx, this.transitions, role, option);
      return { confirmed: true, reservation };
    });
  }
}
