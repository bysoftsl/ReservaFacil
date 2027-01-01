import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { StayPriceResult } from '../../domain/pricing/stay-price';
import { countAdditionalStays, findAvailableRooms } from '../../domain/reservation/allocation';
import { AVAILABILITY_PORT } from '../ports/out/availability.port';
import type { AvailabilityPort } from '../ports/out/availability.port';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import type { RoomData, RoomTypeData } from '../ports/out/inventory.port';
import { PricingRulesService } from './pricing-rules.service';
import { RoomRatesService } from './room-rates.service';

export interface AvailabilityQuery {
  arrival: string;
  departure: string;
  guests: number;
  roomTypeId?: string;
}

export interface RoomTypeAvailability {
  type: RoomTypeData;
  additionalReservations: number;
  rooms: RoomData[];
  price: StayPriceResult;
}

const MAX_STAY_NIGHTS = 90;

@Injectable()
export class AvailabilityService {
  constructor(
    @Inject(AVAILABILITY_PORT) private readonly availability: AvailabilityPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
    private readonly rates: RoomRatesService,
    private readonly rules: PricingRulesService,
  ) {}

  async find({ arrival, departure, guests, roomTypeId }: AvailabilityQuery): Promise<RoomTypeAvailability[]> {
    const now = this.calendar.now();
    validateStayDates(arrival, departure, now.date);
    if (roomTypeId !== undefined) {
      const type = await this.availability.findRoomType(roomTypeId);
      if (type === null) throw new NotFoundException('Tipo de habitación no encontrado.');
      if (guests > type.maxCapacity) {
        throw new UnprocessableEntityException('La cantidad de huéspedes supera la capacidad del tipo.');
      }
    }

    const stay = { arrival, departure, guests };
    const candidates = (await this.availability.load(now, roomTypeId)).filter(({ type }) => type.maxCapacity >= guests);
    const rules = await this.rules.listActive();
    return Promise.all(
      candidates.map(async ({ type, rooms, allocation }) => {
        const available = new Set(findAvailableRooms(allocation, stay));
        return {
          type,
          additionalReservations: available.size === 0 ? 0 : countAdditionalStays(allocation, stay),
          rooms: rooms.filter((room) => available.has(room.id)),
          price: await this.rates.calculatePrice(type.id, arrival, departure, rules),
        };
      }),
    );
  }
}

export function validateStayDates(arrival: string, departure: string, today: string): void {
  validateStayLength(arrival, departure);
  if (arrival < today) throw new UnprocessableEntityException('La fecha de entrada no puede ser pasada.');
}

export function validateStayLength(arrival: string, departure: string): void {
  if (departure <= arrival) {
    throw new UnprocessableEntityException('La fecha de salida debe ser posterior a la de entrada.');
  }
  if (Date.parse(departure) - Date.parse(arrival) > MAX_STAY_NIGHTS * 86_400_000) {
    throw new UnprocessableEntityException(`La estancia no puede superar ${MAX_STAY_NIGHTS} noches.`);
  }
}
