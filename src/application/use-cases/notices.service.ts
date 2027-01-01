import { Inject, Injectable } from '@nestjs/common';
import { isOverdue, isPossibleNoShow } from '../../domain/reservation/hotel-moment';
import type { HotelMoment } from '../../domain/reservation/hotel-moment';
import { ReservationState } from '../../domain/stay-state-machine';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import { NOTICES_PORT } from '../ports/out/notices.port';
import type {
  NoticeData,
  NoticeQuery,
  NoticesPort,
  NoticeSituation,
  NoticeSubject,
  NoticeType,
} from '../ports/out/notices.port';
import { fitsIn } from './reservation-option';

@Injectable()
export class NoticesService {
  constructor(
    @Inject(NOTICES_PORT) private readonly notices: NoticesPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
  ) {}

  list(query: NoticeQuery): Promise<NoticeData[]> {
    return this.notices.listNotices(query);
  }

  /**
   * RF-037, RF-068 and RF-071: opens the notices that are missing and closes those whose situation has ended. It only
   * changes notices and expired requests, never a reservation.
   */
  async refresh(): Promise<void> {
    const now = this.calendar.now();
    await this.notices.expireWaitlistRequests(now.date);
    const situation = await this.notices.load(now);
    const { due, undecided, errors } = decide(situation, now);

    const open = new Set(situation.openNotices.map(keyOf));
    const kept = new Set([...due, ...undecided].map(keyOf));
    await this.notices.save(
      due.filter((subject) => !open.has(keyOf(subject))),
      situation.openNotices.filter((notice) => !kept.has(keyOf(notice))).map(({ id }) => id),
    );
    if (errors.length > 0) throw new AggregateError(errors, 'Some waiting requests could not be evaluated.');
  }
}

function decide({ reservations, waiting, allocations }: NoticeSituation, now: HotelMoment) {
  const due: NoticeSubject[] = [];
  const undecided: NoticeSubject[] = [];
  const errors: unknown[] = [];
  const add = (type: NoticeType, subjectId: string) => due.push({ type, subjectId });

  for (const { id, status, arrival, departure } of reservations) {
    if (status === ReservationState.InStay && isOverdue(departure, now)) add('salida_tardia', id);
    if (status === ReservationState.Confirmed && isPossibleNoShow(arrival, now)) add('posible_ausencia', id);
  }
  // Each request is evaluated on its own: several can be told about the same room (PA-005).
  for (const request of waiting) {
    const allocation = allocations.get(request.roomTypeId);
    try {
      if (allocation !== undefined && fitsIn(allocation, request, now)) add('disponibilidad', request.id);
    } catch (error: unknown) {
      // The allocation search gave up. The notice stays as it was and the other ones are not affected.
      undecided.push({ type: 'disponibilidad', subjectId: request.id });
      errors.push(error);
    }
  }
  return { due, undecided, errors };
}

function keyOf({ type, subjectId }: NoticeSubject): string {
  return `${type}:${subjectId}`;
}
