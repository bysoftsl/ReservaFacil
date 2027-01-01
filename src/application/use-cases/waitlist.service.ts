import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import { RESERVATIONS_PORT } from '../ports/out/reservations.port';
import type {
  ReservationData,
  ReservationsPort,
  ReservationsTransaction,
  WaitlistQuery,
  WaitlistRequestData,
} from '../ports/out/reservations.port';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { isAvailable, resolveRoom } from './reservation-option';
import { confirmStay } from './reservation-records';
import type { Staff } from './reservation-records';

@Injectable()
export class WaitlistService {
  constructor(
    @Inject(RESERVATIONS_PORT) private readonly reservations: ReservationsPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
    private readonly transitions: ChangeStayStateUseCase,
  ) {}

  /** In order of arrival, which is only a guide: the staff can confirm any of them (PA-005). */
  list(query: WaitlistQuery): Promise<WaitlistRequestData[]> {
    return this.reservations.listWaitlistRequests(query);
  }

  async get(id: string): Promise<WaitlistRequestData> {
    return requireRequest(await this.reservations.findWaitlistRequest(id));
  }

  /** RF-039 and RF-040: a rejection leaves the request waiting. */
  confirm(staff: Staff, id: string): Promise<ReservationData> {
    return this.reservations.transaction(async (tx) => {
      const request = await requireWaiting(tx, id);
      const now = this.calendar.now();
      if (request.arrival < now.date) {
        throw new ConflictException('La solicitud esta vencida: su fecha de entrada ya paso.');
      }
      const requested = request.roomId === null ? { roomTypeId: request.roomTypeId } : { roomId: request.roomId };
      const option = { ...request, ...(await resolveRoom(tx, requested, request.guests)) };
      if (!(await isAvailable(tx, option, now))) {
        throw new ConflictException('No hay disponibilidad para confirmar la solicitud.');
      }
      const reservation = await confirmStay(tx, this.transitions, staff.role, option);
      await tx.resolveWaitlistRequest(id, { status: 'confirmada', confirmedReservationId: reservation.id });
      return reservation;
    });
  }

  withdraw(id: string): Promise<WaitlistRequestData> {
    return this.reservations.transaction(async (tx) => {
      await requireWaiting(tx, id);
      return tx.resolveWaitlistRequest(id, { status: 'retirada', confirmedReservationId: null });
    });
  }
}

function requireRequest(request: WaitlistRequestData | null): WaitlistRequestData {
  if (request === null) throw new NotFoundException('Solicitud en espera no encontrada.');
  return request;
}

async function requireWaiting(tx: ReservationsTransaction, id: string): Promise<WaitlistRequestData> {
  const request = requireRequest(await tx.findWaitlistRequest(id));
  if (request.status !== 'en_espera') throw new ConflictException('La solicitud ya no esta en espera.');
  return request;
}
