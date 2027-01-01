export const HOTEL_CALENDAR_PORT = Symbol('HOTEL_CALENDAR_PORT');

export interface HotelCalendarPort {
  /** Current date at the hotel, as YYYY-MM-DD. */
  today(): string;
}
