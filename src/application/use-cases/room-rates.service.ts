import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { fromCents, nightsBetween, toCents } from '../../domain/pricing/base-amount';
import { calculateStayPrice } from '../../domain/pricing/stay-price';
import type { PricingRule, StayPriceResult } from '../../domain/pricing/stay-price';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import { ROOM_RATES_PORT } from '../ports/out/room-rates.port';
import { RatesExistException } from '../rates-exist.exception';
import type { RateChanges, RoomRateData, RoomRateQuery, RoomRatesPort } from '../ports/out/room-rates.port';

type RateRange = { roomTypeId: string; startsOn: string; endsOn: string; amountUsd: string };

const MAX_RANGE_NIGHTS = 366;

@Injectable()
export class RoomRatesService {
  constructor(
    @Inject(ROOM_RATES_PORT) private readonly rates: RoomRatesPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
  ) {}

  async get(id: string): Promise<RoomRateData> {
    const rate = await this.rates.find(id);
    if (rate === null) throw new NotFoundException('Tarifa no encontrada.');
    return rate;
  }

  async list(query: RoomRateQuery): Promise<RoomRateData[]> {
    if (query.from !== undefined && query.to !== undefined) validateInterval(query.from, query.to, 'from', 'to');
    return this.rates.list(query);
  }

  async create({ roomTypeId, night, amountUsd }: Omit<RoomRateData, 'id'>): Promise<RoomRateData> {
    const { created } = await this.setNights(roomTypeId, [night], amountUsd, false);
    return created[0];
  }

  /**
   * Sets the rate of every night of [startsOn, endsOn), or of none: the nights that already have one are only changed if
   * `mayReplace` authorises it.
   */
  async setRange({ roomTypeId, startsOn, endsOn, amountUsd }: RateRange, mayReplace = false): Promise<RoomRateData[]> {
    validateInterval(startsOn, endsOn, 'startsOn', 'endsOn');
    if (Date.parse(endsOn) - Date.parse(startsOn) > MAX_RANGE_NIGHTS * 86_400_000) {
      throw new UnprocessableEntityException(`El rango no puede superar ${MAX_RANGE_NIGHTS} noches.`);
    }
    const nights = nightsBetween(startsOn, endsOn);
    const { created, replaced } = await this.setNights(roomTypeId, nights, amountUsd, mayReplace);
    return [...created, ...replaced].sort((a, b) => a.night.localeCompare(b.night));
  }

  async updateAmount(id: string, amountUsd: string): Promise<RoomRateData> {
    const amount = validateAmount(amountUsd);
    const rate = await this.get(id);
    this.assertNotPast(rate.night);
    await this.rates.updateAmount(id, amount);
    return { ...rate, amountUsd: amount };
  }

  /** RF-046, RF-048 and RF-074. The caller must have validated the dates of the stay (RF-064). */
  async calculatePrice(
    roomTypeId: string,
    arrival: string,
    departure: string,
    rules: readonly PricingRule[],
  ): Promise<StayPriceResult> {
    const rates = await this.rates.list({ roomTypeId, from: arrival, to: departure });
    return calculateStayPrice(arrival, departure, rates, rules);
  }

  private setNights(
    roomTypeId: string,
    nights: string[],
    amountUsd: string,
    mayReplace: boolean,
  ): Promise<RateChanges> {
    const amount = validateAmount(amountUsd);
    this.assertNotPast(nights[0]);
    return this.rates.transaction(async (tx) => {
      const type = await tx.lockRoomType(roomTypeId);
      if (type === null) throw new NotFoundException('Tipo de habitación no encontrado.');
      if (!type.active) throw new ConflictException('El tipo de habitación está desactivado.');
      const last = nights[nights.length - 1];
      const existing = (await tx.list({ roomTypeId, from: nights[0] })).filter(({ night }) => night <= last);
      if (existing.length > 0) {
        if (!mayReplace) throw new RatesExistException(existing.length, existing[0].night);
        await tx.updateAmounts(
          existing.map(({ id }) => id),
          amount,
        );
      }
      const taken = new Set(existing.map(({ night }) => night));
      const empty = nights.filter((night) => !taken.has(night));
      return {
        created: await tx.create(empty.map((night) => ({ roomTypeId, night, amountUsd: amount }))),
        replaced: existing.map((rate) => ({ ...rate, amountUsd: amount })),
      };
    });
  }

  private assertNotPast(night: string): void {
    if (night < this.calendar.now().date) {
      throw new UnprocessableEntityException('No se pueden crear ni modificar tarifas de noches pasadas.');
    }
  }
}

function validateAmount(amountUsd: string): string {
  const cents = toCents(amountUsd);
  if (cents === 0n) throw new UnprocessableEntityException('El importe debe ser mayor que cero.');
  return fromCents(cents);
}

function validateInterval(start: string, end: string, startName: string, endName: string): void {
  if (end <= start) throw new UnprocessableEntityException(`${endName} debe ser posterior a ${startName}.`);
}
