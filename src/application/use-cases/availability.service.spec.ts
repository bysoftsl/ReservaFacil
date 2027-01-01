import { describe, expect, it, jest } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import { RoomState } from '../../domain/stay-state-machine';
import type { AvailabilityPort } from '../ports/out/availability.port';
import type { RoomData, RoomTypeData } from '../ports/out/inventory.port';
import { AvailabilityService } from './availability.service';
import type { PricingRulesService } from './pricing-rules.service';
import type { RoomRatesService } from './room-rates.service';

const type: RoomTypeData = { id: '1', name: 'Doble', description: null, maxCapacity: 3, active: true };
const room: RoomData = {
  id: '10',
  number: '101',
  roomTypeId: '1',
  capacity: 2,
  location: 'Planta 1',
  description: null,
  active: true,
  operationalState: RoomState.Cleaning,
};
const price = { ok: true as const, nights: [], baseAmountUsd: '200.00', concepts: [], totalUsd: '200.00' };
const query = { arrival: '2027-05-10', departure: '2027-05-12', guests: 2 };

function createService() {
  const load = jest
    .fn<AvailabilityPort['load']>()
    .mockResolvedValue([{ type, rooms: [room], allocation: { rooms: [room], blocks: [], stays: [] } }]);
  const findRoomType = async (id: string) => (id === '1' ? type : null);
  const calculatePrice = jest.fn<RoomRatesService['calculatePrice']>().mockResolvedValue(price);
  const rates = { calculatePrice } as unknown as RoomRatesService;
  return {
    service: new AvailabilityService(
      { load, findRoomType },
      { now: () => ({ date: '2027-05-10', time: '10:00' }) },
      rates,
      { listActive: async () => [] } as unknown as PricingRulesService,
    ),
    load,
    calculatePrice,
  };
}

async function statusOf(operation: Promise<unknown>): Promise<number | undefined> {
  return operation.then(
    () => undefined,
    (error: unknown) => (error as HttpException).getStatus(),
  );
}

describe('AvailabilityService', () => {
  it('offers a compatible room with its price, even while it is being cleaned today (CA-018)', async () => {
    const { service, load, calculatePrice } = createService();
    await expect(service.find(query)).resolves.toEqual([{ type, rooms: [room], additionalReservations: 1, price }]);
    expect(load).toHaveBeenCalledWith({ date: '2027-05-10', time: '10:00' }, undefined);
    expect(calculatePrice).toHaveBeenCalledWith('1', '2027-05-10', '2027-05-12', []);
  });

  it('keeps the availability when a night has no rate', async () => {
    const { service, calculatePrice } = createService();
    const missing = { ok: false as const, problems: [{ night: '2027-05-11', reason: 'tarifa_ausente' as const }] };
    calculatePrice.mockResolvedValue(missing);
    await expect(service.find(query)).resolves.toMatchObject([{ additionalReservations: 1, price: missing }]);
  });

  it('rejects too many guests for a requested type, and omits the types that are too small otherwise', async () => {
    const { service } = createService();
    expect(await statusOf(service.find({ ...query, guests: 4, roomTypeId: '1' }))).toBe(422);
    await expect(service.find({ ...query, guests: 4 })).resolves.toEqual([]);
    await expect(service.find({ ...query, guests: 3 })).resolves.toMatchObject([
      { rooms: [], additionalReservations: 0 },
    ]);
    expect(await statusOf(service.find({ ...query, roomTypeId: '9' }))).toBe(404);
  });

  it.each([
    ['the same day', '2027-05-10', '2027-05-10', 422],
    ['inverted dates', '2027-05-12', '2027-05-11', 422],
    ['a past arrival', '2027-05-09', '2027-05-11', 422],
    ['91 nights', '2027-05-10', '2027-08-09', 422],
    ['90 nights', '2027-05-10', '2027-08-08', undefined],
  ])('validates %s', async (_name, arrival, departure, status) => {
    expect(await statusOf(createService().service.find({ arrival, departure, guests: 2 }))).toBe(status);
  });
});
