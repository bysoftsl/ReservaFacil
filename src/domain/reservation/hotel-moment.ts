/** Date and time shown by the hotel clock. */
export interface HotelMoment {
  /** YYYY-MM-DD */
  readonly date: string;
  /** HH:mm, 24 hours. */
  readonly time: string;
}

/** RF-066 */
const CHECK_IN_TIME = '15:00';
/** RF-068: half an hour after the normal check-out time. */
const LATE_DEPARTURE_TIME = '12:30';
/** RF-071 */
const POSSIBLE_NO_SHOW_TIME = '22:00';

function hasReached(now: HotelMoment, date: string, time: string): boolean {
  return now.date > date || (now.date === date && now.time >= time);
}

export function isCheckInOpen(arrival: string, now: HotelMoment): boolean {
  return hasReached(now, arrival, CHECK_IN_TIME);
}

export function isOverdue(departure: string, now: HotelMoment): boolean {
  return hasReached(now, departure, LATE_DEPARTURE_TIME);
}

export function isPossibleNoShow(arrival: string, now: HotelMoment): boolean {
  return hasReached(now, arrival, POSSIBLE_NO_SHOW_TIME);
}
