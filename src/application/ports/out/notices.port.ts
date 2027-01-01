import type { TypeAllocation } from '../../../domain/reservation/allocation';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';
import type { InventoryPageRequest } from './inventory.port';
import type { ReservationData, StayOption } from './reservations.port';

export const NOTICES_PORT = Symbol('NOTICES_PORT');

export type NoticeType = 'disponibilidad' | 'salida_tardia' | 'posible_ausencia';
/** A notice closes by itself when the situation that caused it ends. */
export type NoticeState = 'vigente' | 'cerrado';

export interface NoticeSubject {
  type: NoticeType;
  /** A waiting request for `disponibilidad`; a reservation for the other types. */
  subjectId: string;
}

export interface OpenNotice extends NoticeSubject {
  id: string;
}

export interface NoticeData {
  id: string;
  type: NoticeType;
  status: NoticeState;
  /** ISO 8601 instants in UTC. */
  createdAt: string;
  closedAt: string | null;
  waitlistRequestId: string | null;
  reservationId: string | null;
  /** Current dates and option of the request or reservation, without guest data. */
  stay: StayOption;
}

export interface NoticeQuery extends InventoryPageRequest {
  type?: NoticeType;
  status?: NoticeState;
}

/** Everything needed to decide which notices should be open, read from one snapshot. */
export interface NoticeSituation {
  openNotices: OpenNotice[];
  /** Guests who should have arrived or left by today. */
  reservations: Pick<ReservationData, 'id' | 'status' | 'arrival' | 'departure'>[];
  waiting: (StayOption & { id: string })[];
  /** By room type, for every type that somebody is waiting for. */
  allocations: Map<string, TypeAllocation>;
}

export interface NoticesPort {
  listNotices(query: NoticeQuery): Promise<NoticeData[]>;
  /** Waiting requests whose arrival date has passed can no longer be confirmed. */
  expireWaitlistRequests(today: string): Promise<void>;
  load(now: HotelMoment): Promise<NoticeSituation>;
  /** Never leaves two open notices for the same subject, even if several instances save at once. */
  save(opened: NoticeSubject[], closedIds: string[]): Promise<void>;
}
