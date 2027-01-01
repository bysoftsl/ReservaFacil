import { Injectable } from '@nestjs/common';
import type { HotelCalendarPort } from '../../../application/ports/out/hotel-calendar.port';

// The "sv-SE" locale formats dates as YYYY-MM-DD.
const hotelDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Guayaquil', dateStyle: 'short' });

@Injectable()
export class HotelCalendarAdapter implements HotelCalendarPort {
  today(): string {
    return hotelDate.format(new Date());
  }
}
