import { Injectable } from '@nestjs/common';
import type { HotelCalendarPort } from '../../../application/ports/out/hotel-calendar.port';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';

// The "sv-SE" locale formats them as "YYYY-MM-DD HH:mm".
const hotelClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Guayaquil',
  dateStyle: 'short',
  timeStyle: 'short',
});

/** Instant at which a hotel date starts. Ecuador's mainland is always at UTC-5. */
export function hotelDayStart(date: string): Date {
  return new Date(`${date}T00:00:00-05:00`);
}

@Injectable()
export class HotelCalendarAdapter implements HotelCalendarPort {
  now(): HotelMoment {
    const [date, time] = hotelClock.format(new Date()).split(' ');
    return { date, time };
  }
}
