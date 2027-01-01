import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import type { NightlyRate } from '../../domain/pricing/base-amount';
import type { TypeAllocation } from '../../domain/reservation/allocation';
import { planStayTransition, RoomState } from '../../domain/stay-state-machine';
import type { RoomData, RoomTypeData } from '../ports/out/inventory.port';
import type {
  ReservationData,
  ReservationsPort,
  ReservationsTransaction,
  WaitlistRequestData,
} from '../ports/out/reservations.port';
import { RateProblemException } from '../rate-problem.exception';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { ReservationsService } from './reservations.service';

const guest = { fullName: 'Ana Vera', identityDocument: '0912345678', phone: null, email: null, notes: null };
const stay = { arrival: '2027-05-10', departure: '2027-05-12', guests: 2, guest };

class FakeReservations implements ReservationsPort, ReservationsTransaction {
  type: RoomTypeData = { id: '1', name: 'Doble', description: null, maxCapacity: 3, active: true };
  room: RoomData = {
    id: '10',
    number: '101',
    roomTypeId: '1',
    capacity: 2,
    location: 'Planta 1',
    description: null,
    active: true,
    operationalState: RoomState.PendingCleaning,
  };
  blocks: TypeAllocation['blocks'] = [];
  rates: NightlyRate[] = [
    { night: '2027-05-10', amountUsd: '100.00' },
    { night: '2027-05-11', amountUsd: '120.00' },
  ];
  reservations: ReservationData[] = [];
  waitlist: WaitlistRequestData[] = [];

  findReservation = async (id: string) => this.reservations.find((row) => row.id === id) ?? null;
  findWaitlistRequest = async (id: string) => this.waitlist.find((row) => row.id === id) ?? null;
  findRoom = async (id: string) => (id === '10' ? this.room : null);
  findRoomType = async (id: string) => (id === '1' ? this.type : null);
  allocationOf = async () => ({ rooms: [this.room], blocks: this.blocks, stays: this.reservations });
  ratesOf = async () => this.rates;
  createReservation = async (data: Omit<ReservationData, 'id'>) => {
    const row = { ...data, id: String(this.reservations.length + 1) };
    this.reservations.push(row);
    return row;
  };
  createWaitlistRequest = async (data: Omit<WaitlistRequestData, 'id'>) => {
    const row = { ...data, id: String(this.waitlist.length + 1) };
    this.waitlist.push(row);
    return row;
  };
  transaction = <T>(operation: (tx: ReservationsTransaction) => Promise<T>) => operation(this);
}

describe('ReservationsService', () => {
  let store: FakeReservations;
  let service: ReservationsService;

  beforeEach(() => {
    store = new FakeReservations();
    const transitions = new ChangeStayStateUseCase({ validateTransition: planStayTransition });
    service = new ReservationsService(store, { today: () => '2027-05-10' }, transitions);
  });

  const byRoom = (change = {}) => service.create('recepcionista', { ...stay, option: { roomId: '10' }, ...change });
  const byType = (change = {}) => service.create('recepcionista', { ...stay, option: { roomTypeId: '1' }, ...change });

  async function failureOf(operation: Promise<unknown>): Promise<HttpException> {
    const error = await operation.then(
      () => undefined,
      (reason: unknown) => reason as HttpException,
    );
    if (!error) throw new Error('The operation should have failed.');
    return error;
  }

  it('confirms a specific room and keeps the calculated amount (CA-019)', async () => {
    await expect(byRoom()).resolves.toEqual({
      confirmed: true,
      reservation: { ...stay, id: '1', roomTypeId: '1', roomId: '10', status: 'confirmada', baseAmountUsd: '220.00' },
    });
  });

  it('confirms a type without assigning a room (CA-020)', async () => {
    await expect(byType()).resolves.toMatchObject({ confirmed: true, reservation: { roomTypeId: '1', roomId: null } });
  });

  it.each([
    ['room', { roomId: '10' }, '10'],
    ['type', { roomTypeId: '1' }, null],
  ])('registers a waiting request with its data when the %s is taken (CA-030, CA-031)', async (_n, option, roomId) => {
    await byType();
    await expect(byRoom({ option })).resolves.toEqual({
      confirmed: false,
      request: { ...stay, id: '1', roomTypeId: '1', roomId, status: 'en_espera', requestedAt: expect.any(String) },
    });
    expect(store.reservations).toHaveLength(1);
  });

  it('does not confirm a room blocked for part of the stay (CA-066)', async () => {
    store.blocks = [{ roomId: '10', startsOn: '2027-05-11', endsOn: null }];
    await expect(byRoom()).resolves.toMatchObject({ confirmed: false });
  });

  it('rejects a stay without a valid rate every night, writing nothing (CA-090)', async () => {
    store.rates = [store.rates[0]];
    const missing = await failureOf(byRoom());
    expect(missing).toBeInstanceOf(RateProblemException);
    expect(missing).toMatchObject({
      roomTypeId: '1',
      rateProblems: [{ night: '2027-05-11', reason: 'tarifa_ausente' }],
    });
    store.rates = [store.rates[0], { night: '2027-05-11', amountUsd: '1' }, { night: '2027-05-11', amountUsd: '1' }];
    expect(await failureOf(byType())).toMatchObject({
      rateProblems: [{ night: '2027-05-11', reason: 'tarifas_solapadas' }],
    });
    expect([store.reservations, store.waitlist]).toEqual([[], []]);
  });

  it('prefers the waiting list when there is neither a room nor a rate', async () => {
    await byRoom();
    store.rates = [];
    await expect(byRoom()).resolves.toMatchObject({ confirmed: false });
  });

  it('validates capacity, dates and the requested option without writing', async () => {
    expect((await failureOf(byRoom({ guests: 3 }))).getStatus()).toBe(422);
    expect((await failureOf(byType({ guests: 4 }))).getStatus()).toBe(422);
    for (const departure of ['2027-05-10', '2027-05-09']) {
      expect((await failureOf(byRoom({ departure }))).getStatus()).toBe(422);
    }
    expect((await failureOf(byRoom({ arrival: '2027-05-09' }))).getStatus()).toBe(422);
    expect((await failureOf(byRoom({ option: { roomId: '9' } }))).getStatus()).toBe(404);
    expect((await failureOf(byRoom({ option: { roomTypeId: '9' } }))).getStatus()).toBe(404);
    store.room = { ...store.room, active: false };
    store.type = { ...store.type, active: false };
    expect((await failureOf(byRoom())).getStatus()).toBe(409);
    expect((await failureOf(byType())).getStatus()).toBe(409);
    expect([store.reservations, store.waitlist]).toEqual([[], []]);
  });

  it('answers 404 for unknown records', async () => {
    expect((await failureOf(service.getReservation('9'))).getStatus()).toBe(404);
    expect((await failureOf(service.getWaitlistRequest('9'))).getStatus()).toBe(404);
  });
});
