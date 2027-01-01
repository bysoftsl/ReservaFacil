import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import { planStayTransition } from '../../domain/stay-state-machine';
import { RateProblemException } from '../rate-problem.exception';
import { FakeReservations } from '../testing/fake-reservations';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { ReservationsService } from './reservations.service';

const guest = { fullName: 'Ana Vera', identityDocument: '0912345678', phone: null, email: null, notes: null };
const stay = { arrival: '2027-05-10', departure: '2027-05-12', guests: 2, guest };

describe('ReservationsService', () => {
  let store: FakeReservations;
  let service: ReservationsService;

  beforeEach(() => {
    store = new FakeReservations();
    const transitions = new ChangeStayStateUseCase({ validateTransition: planStayTransition });
    service = new ReservationsService(store, { now: () => ({ date: '2027-05-10', time: '10:00' }) }, transitions);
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
      reservation: {
        ...stay,
        id: '1',
        roomTypeId: '1',
        roomId: '10',
        status: 'confirmada',
        baseAmountUsd: '220.00',
        cancellationReason: null,
        checkedInAt: null,
        checkedOutAt: null,
      },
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
      request: {
        ...stay,
        id: '1',
        roomTypeId: '1',
        roomId,
        status: 'en_espera',
        requestedAt: expect.any(String),
        originalReservationId: null,
      },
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
