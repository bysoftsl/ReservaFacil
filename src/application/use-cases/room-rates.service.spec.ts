import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import type { RoomRateData, RoomRateQuery, RoomRatesPort, RoomRatesTransaction } from '../ports/out/room-rates.port';
import { RoomRatesService } from './room-rates.service';

class FakeRates implements RoomRatesPort, RoomRatesTransaction {
  rows: RoomRateData[] = [];
  type: { active: boolean } | null = { active: true };

  find = async (id: string) => this.rows.find((row) => row.id === id) ?? null;
  lockRoomType = async () => this.type;
  list = async ({ roomTypeId, from = '', to = '9999' }: RoomRateQuery) =>
    this.rows.filter((row) => row.roomTypeId === roomTypeId && row.night >= from && row.night < to);
  create = async (rates: Omit<RoomRateData, 'id'>[]) => {
    const created = rates.map((rate, index) => ({ ...rate, id: String(this.rows.length + index + 1) }));
    this.rows.push(...created);
    return created;
  };
  updateAmount = async (id: string, amountUsd: string) => {
    this.rows = this.rows.map((row) => (row.id === id ? { ...row, amountUsd } : row));
  };
  transaction = <T>(operation: (rates: RoomRatesTransaction) => Promise<T>) => operation(this);
}

describe('RoomRatesService', () => {
  let store: FakeRates;
  let service: RoomRatesService;

  beforeEach(() => {
    store = new FakeRates();
    service = new RoomRatesService(store, { now: () => ({ date: '2027-05-10', time: '10:00' }) });
  });

  async function expectRejection(operation: Promise<unknown>, status: number): Promise<void> {
    const before = [...store.rows];
    const error = await operation.then(
      () => undefined,
      (reason: unknown) => reason as HttpException,
    );
    expect(error?.getStatus()).toBe(status);
    expect(store.rows).toEqual(before);
  }

  const rate = { roomTypeId: '1', night: '2027-05-10', amountUsd: '100' };
  const range = { roomTypeId: '1', startsOn: '2027-05-10', endsOn: '2027-05-13', amountUsd: '90.5' };

  it('creates a rate from tonight on, never for a past night', async () => {
    await expect(service.create(rate)).resolves.toMatchObject({ ...rate, amountUsd: '100.00' });
    await expectRejection(service.create({ ...rate, night: '2027-05-09' }), 422);
    await expectRejection(service.createRange({ ...range, startsOn: '2027-05-09' }), 422);
  });

  it.each(['0', '0.00'])('rejects the amount %s', async (amountUsd) => {
    await expectRejection(service.create({ ...rate, amountUsd }), 422);
    await expectRejection(service.createRange({ ...range, amountUsd }), 422);
    await service.create(rate);
    await expectRejection(service.updateAmount('1', amountUsd), 422);
  });

  it('creates a range without the end date, or nothing if a night is taken', async () => {
    await service.createRange(range);
    expect(store.rows.map(({ night, amountUsd }) => [night, amountUsd])).toEqual([
      ['2027-05-10', '90.50'],
      ['2027-05-11', '90.50'],
      ['2027-05-12', '90.50'],
    ]);
    await expectRejection(service.createRange({ ...range, startsOn: '2027-05-12', endsOn: '2027-05-20' }), 409);
    await expectRejection(service.create({ ...rate, night: '2027-05-11' }), 409);
    await expect(service.create({ ...rate, night: '2027-05-13' })).resolves.toBeDefined();
    await expect(service.createRange({ ...range, roomTypeId: '2' })).resolves.toHaveLength(3);
  });

  it('limits a range to 1-366 nights', async () => {
    await expectRejection(service.createRange({ ...range, endsOn: range.startsOn }), 422);
    await expectRejection(service.createRange({ ...range, endsOn: '2028-05-11' }), 422);
    await expect(service.createRange({ ...range, endsOn: '2028-05-10' })).resolves.toHaveLength(366);
  });

  it('needs an existing and active type', async () => {
    store.type = { active: false };
    await expectRejection(service.create(rate), 409);
    store.type = null;
    await expectRejection(service.create(rate), 404);
  });

  it('modifies the amount of current and future nights only (RF-045)', async () => {
    store.rows = [
      { ...rate, id: '1' },
      { ...rate, id: '2', night: '2027-05-09' },
    ];
    await expect(service.updateAmount('1', '110.5')).resolves.toMatchObject({ amountUsd: '110.50' });
    expect(store.rows[0].amountUsd).toBe('110.50');
    await expectRejection(service.updateAmount('2', '110'), 422);
    await expectRejection(service.updateAmount('9', '110'), 404);
  });

  it('calculates with the rates of the requested type only', async () => {
    await service.createRange(range);
    await service.create({ ...rate, roomTypeId: '2' });
    await expect(service.calculatePrice('1', '2027-05-10', '2027-05-12', [])).resolves.toMatchObject({
      ok: true,
      baseAmountUsd: '181.00',
      totalUsd: '181.00',
    });
    await expect(service.calculatePrice('2', '2027-05-10', '2027-05-12', [])).resolves.toEqual({
      ok: false,
      problems: [{ night: '2027-05-11', reason: 'tarifa_ausente' }],
    });
  });
});
