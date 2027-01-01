import { Injectable } from '@nestjs/common';
import type { HotelCalendarPort } from '../../../application/ports/out/hotel-calendar.port';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';

// The "sv-SE" locale formats them as "YYYY-MM-DD HH:mm".
const hotelClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Guayaquil',
  dateStyle: 'short',
  timeStyle: 'short',
});

@Injectable()
export class HotelCalendarAdapter implements HotelCalendarPort {
  now(): HotelMoment {
    const [date, time] = hotelClock.format(new Date()).split(' ');
    return { date, time };
  }
}
