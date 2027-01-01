import type { HotelMoment } from '../../../domain/reservation/hotel-moment';

export const HOTEL_CALENDAR_PORT = Symbol('HOTEL_CALENDAR_PORT');

export interface HotelCalendarPort {
  /** Current date and time at the hotel. */
  now(): HotelMoment;
}
