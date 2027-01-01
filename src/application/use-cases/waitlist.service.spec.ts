import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import { planStayTransition, ReservationState } from '../../domain/stay-state-machine';
import type { ReservationData, WaitlistRequestData } from '../ports/out/reservations.port';
import { RateProblemException } from '../rate-problem.exception';
import { FakeReservations } from '../testing/fake-reservations';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { WaitlistService } from './waitlist.service';

const staff = { id: '2', role: 'recepcionista' as const };
const guest = { fullName: 'Ana Vera', identityDocument: '0912345678', phone: null, email: null, notes: null };
const stay = { arrival: '2027-05-10', departure: '2027-05-12', guests: 2, roomTypeId: '1', roomId: '10', guest };
const waiting: WaitlistRequestData = {
  ...stay,
  id: '1',
  status: 'en_espera',
  requestedAt: '2027-05-01T10:00:00.000Z',
  originalReservationId: null,
  confirmedReservationId: null,
};
const reservation: ReservationData = {
  ...stay,
  id: '1',
  status: ReservationState.Confirmed,
  baseAmountUsd: '220.00',
  totalUsd: '220.00',
  cancellationReason: null,
  checkedInAt: null,
  checkedOutAt: null,
};

describe('WaitlistService', () => {
  let store: FakeReservations;
  let service: WaitlistService;
  let today: string;

  beforeEach(() => {
    store = new FakeReservations();
    store.waitlist = [waiting];
    today = '2027-05-10';
    const transitions = new ChangeStayStateUseCase({ validateTransition: planStayTransition });
    service = new WaitlistService(store, { now: () => ({ date: today, time: '10:00' }) }, transitions);
  });

  async function rejectionOf(operation: Promise<unknown>): Promise<HttpException> {
    const before = structuredClone([store.reservations, store.waitlist]);
    const error = await operation.then(
      () => undefined,
      (reason: unknown) => reason as HttpException,
    );
    if (!error) throw new Error('The operation should have failed.');
    expect([store.reservations, store.waitlist]).toEqual(before);
    return error;
  }
  const expectConflict = async (operation: Promise<unknown>) =>
    expect((await rejectionOf(operation)).getStatus()).toBe(409);

  it('confirms the requested option with the rates in force (CA-039)', async () => {
    await expect(service.confirm(staff, '1')).resolves.toEqual(reservation);
    expect(store.waitlist).toEqual([{ ...waiting, status: 'confirmada', confirmedReservationId: '1' }]);
  });

  it('confirms a type without assigning a room', async () => {
    store.waitlist = [{ ...waiting, roomId: null }];
    await expect(service.confirm(staff, '1')).resolves.toMatchObject({ roomTypeId: '1', roomId: null });
  });

  it('keeps the request waiting when there is no room left (CA-040)', async () => {
    store.reservations = [reservation];
    await expectConflict(service.confirm(staff, '1'));
  });

  it('keeps the request waiting when a rate is missing (CA-090)', async () => {
    store.rates = store.rates.slice(0, 1);
    const error = await rejectionOf(service.confirm(staff, '1'));
    expect(error).toBeInstanceOf(RateProblemException);
    expect(error.getStatus()).toBe(409);
  });

  it('rejects an arrival date in the past even if it has not been marked as expired yet', async () => {
    today = '2027-05-11';
    await expectConflict(service.confirm(staff, '1'));
  });

  it('withdraws a waiting request', async () => {
    await expect(service.withdraw('1')).resolves.toEqual({ ...waiting, status: 'retirada' });
  });

  it.each(['confirmada', 'vencida', 'retirada'] as const)('does not touch a request in "%s"', async (status) => {
    store.waitlist = [{ ...waiting, status }];
    await expectConflict(service.confirm(staff, '1'));
    await expectConflict(service.withdraw('1'));
  });

  it('answers 404 for an unknown request', async () => {
    for (const operation of [() => service.get('9'), () => service.confirm(staff, '9'), () => service.withdraw('9')]) {
      expect((await rejectionOf(operation())).getStatus()).toBe(404);
    }
  });
});
