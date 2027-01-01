import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import { planStayTransition, ReservationState } from '../../domain/stay-state-machine';
import type { ReservationData } from '../ports/out/reservations.port';
import { CancellationRequiredException } from '../cancellation-required.exception';
import { FakeReservations } from '../testing/fake-reservations';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { ReservationChangesService } from './reservation-changes.service';

const admin = { id: '1', role: 'administrador' as const };
const reception = { id: '2', role: 'recepcionista' as const };
const guest = { fullName: 'Ana Vera', identityDocument: '0912345678', phone: null, email: null, notes: null };
const reservation: ReservationData = {
  id: '1',
  arrival: '2027-05-10',
  departure: '2027-05-12',
  guests: 2,
  guest,
  roomTypeId: '1',
  roomId: '10',
  status: ReservationState.Confirmed,
  baseAmountUsd: '50.00',
  totalUsd: '50.00',
  cancellationReason: null,
  checkedInAt: null,
  checkedOutAt: null,
};
// Takes the only room from the 12th on, so that extending the first reservation has no availability.
const next: ReservationData = { ...reservation, id: '2', arrival: '2027-05-12', departure: '2027-05-14' };

describe('ReservationChangesService', () => {
  let store: FakeReservations;
  let service: ReservationChangesService;

  beforeEach(() => {
    store = new FakeReservations();
    store.reservations = [reservation];
    store.rates = ['10', '11', '12'].map((day) => ({ night: `2027-05-${day}`, amountUsd: '100.00' }));
    const transitions = new ChangeStayStateUseCase({ validateTransition: planStayTransition });
    service = new ReservationChangesService(store, { now: () => ({ date: '2027-05-09', time: '10:00' }) }, transitions);
  });

  async function expectRejection(operation: Promise<unknown>, status: number): Promise<void> {
    const before = [store.reservations, store.waitlist, store.changeRequests].map((rows) => [...rows]);
    const error = await operation.then(
      () => undefined,
      (reason: unknown) => reason as HttpException,
    );
    expect(error?.getStatus()).toBe(status);
    expect([store.reservations, store.waitlist, store.changeRequests]).toEqual(before);
  }

  async function requestExtension(): Promise<string> {
    store.reservations = [reservation, next];
    const outcome = await service.modify(reception, '1', { departure: '2027-05-13' });
    if (outcome.kind !== 'pending') throw new Error(`Unexpected outcome: ${outcome.kind}`);
    return outcome.request.id;
  }

  describe('assigning a room (RF-021)', () => {
    it('assigns a room without changing the amount', async () => {
      store.reservations = [{ ...reservation, roomId: null }];
      await expect(service.assignRoom(reception, '1', '10')).resolves.toEqual(reservation);
    });

    it('rejects an assigned or unconfirmed reservation, and an unavailable or incompatible room', async () => {
      await expectRejection(service.assignRoom(reception, '1', '10'), 409);
      const unassigned = { ...reservation, roomId: null };
      store.reservations = [{ ...unassigned, status: ReservationState.Cancelled }];
      await expectRejection(service.assignRoom(reception, '1', '10'), 409);
      store.reservations = [unassigned, { ...reservation, id: '2' }];
      await expectRejection(service.assignRoom(reception, '1', '10'), 409);
      store.reservations = [unassigned];
      await expectRejection(service.assignRoom(reception, '1', '9'), 404);
      store.room = { ...store.room, roomTypeId: '2' };
      await expectRejection(service.assignRoom(reception, '1', '10'), 422);
      store.room = { ...store.room, roomTypeId: '1', capacity: 1 };
      await expectRejection(service.assignRoom(reception, '1', '10'), 422);
    });
  });

  describe('modifying with availability (RF-029)', () => {
    it('recalculates the amount when the dates change, without competing with itself', async () => {
      await expect(service.modify(reception, '1', { departure: '2027-05-13' })).resolves.toEqual({
        kind: 'updated',
        reservation: { ...reservation, departure: '2027-05-13', baseAmountUsd: '300.00', totalUsd: '300.00' },
      });
    });

    it('keeps the amount when neither the dates nor the type change', async () => {
      await expect(service.modify(reception, '1', { guests: 1 })).resolves.toMatchObject({
        reservation: { guests: 1, roomId: '10', baseAmountUsd: '50.00' },
      });
      await expect(service.modify(reception, '1', { room: { roomTypeId: '1' } })).resolves.toMatchObject({
        reservation: { roomId: null, baseAmountUsd: '50.00' },
      });
      await expect(service.modify(reception, '1', { guests: 3 })).resolves.toMatchObject({ kind: 'pending' });
    });

    it('rejects missing rates, excess guests and invalid dates', async () => {
      await expectRejection(service.modify(reception, '1', { departure: '2027-05-14' }), 409);
      await expectRejection(service.modify(reception, '1', { guests: 3 }), 422);
      await expectRejection(service.modify(reception, '1', { departure: '2027-05-10' }), 422);
      await expectRejection(service.modify(reception, '1', { arrival: '2027-05-08' }), 422);
      await expectRejection(service.modify(reception, '1', { departure: '2027-08-09' }), 422);
      await expectRejection(service.modify(reception, '9', { guests: 1 }), 404);
    });

    it.each([ReservationState.Finalized, ReservationState.NoShow, ReservationState.Cancelled])(
      'rejects a reservation in "%s"',
      async (status) => {
        store.reservations = [{ ...reservation, status }];
        await expectRejection(service.modify(admin, '1', { guests: 1 }), 409);
      },
    );
  });

  describe('a guest already in the hotel', () => {
    beforeEach(() => {
      store.reservations = [{ ...reservation, arrival: '2027-05-08', status: ReservationState.InStay }];
      store.rates = ['08', '09', '10', '11', '12'].map((day) => ({ night: `2027-05-${day}`, amountUsd: '20.00' }));
    });

    it('can only change the departure date', async () => {
      for (const change of [{ guests: 1 }, { arrival: '2027-05-09' }, { room: { roomTypeId: '1' } }]) {
        await expectRejection(service.modify(admin, '1', change), 409);
      }
      await expect(service.modify(reception, '1', { departure: '2027-05-13' })).resolves.toMatchObject({
        reservation: { departure: '2027-05-13', status: 'en_estancia', baseAmountUsd: '100.00' },
      });
      await expectRejection(service.modify(reception, '1', { departure: '2027-05-08' }), 422);
    });

    it('is neither cancelled nor left pending when there is no room for the extension (CA-081)', async () => {
      store.reservations.push(next);
      for (const staff of [admin, reception]) {
        await expectRejection(service.modify(staff, '1', { departure: '2027-05-13' }), 409);
      }
    });
  });

  describe('modifying without availability', () => {
    it('leaves the change of reception pending and the reservation active (CA-032)', async () => {
      await requestExtension();
      expect(store.reservations[0]).toEqual(reservation);
      expect(store.changeRequests).toEqual([
        {
          id: '1',
          reservationId: '1',
          arrival: '2027-05-10',
          departure: '2027-05-13',
          guests: 2,
          roomTypeId: '1',
          roomId: '10',
          status: 'pendiente',
          requestedBy: '2',
          requestedAt: expect.any(String),
          resolvedBy: null,
          resolvedAt: null,
        },
      ]);
      await expectRejection(service.modify(reception, '1', { departure: '2027-05-14' }), 409);
    });

    it('cancels and moves to the waiting list when an administrator does it (CA-035)', async () => {
      await requestExtension();
      const outcome = await service.modify(admin, '1', { departure: '2027-05-14' }, true);
      expect(outcome).toMatchObject({
        kind: 'waitlisted',
        reservation: { id: '1', status: 'cancelada', departure: '2027-05-12' },
        request: { departure: '2027-05-14', guest, originalReservationId: '1', status: 'en_espera' },
      });
      expect(store.changeRequests[0].status).toBe('anulada');
    });

    it('does not cancel unless the administrator authorises it (CA-102)', async () => {
      const id = await requestExtension();
      for (const authorised of [undefined, false]) {
        const change = service.modify(admin, '1', { departure: '2027-05-13' }, authorised);
        await expect(change).rejects.toBeInstanceOf(CancellationRequiredException);
        await expect(service.approve(admin, id, authorised)).rejects.toBeInstanceOf(CancellationRequiredException);
      }
      await expectRejection(service.modify(admin, '1', { departure: '2027-05-13' }), 409);
      await expectRejection(service.approve(admin, id), 409);
    });

    it('ignores the authorisation when there is a room, and when reception sends it (CA-103)', async () => {
      await expect(service.modify(admin, '1', { departure: '2027-05-13' }, true)).resolves.toMatchObject({
        kind: 'updated',
        reservation: { status: 'confirmada' },
      });
      store.reservations = [reservation, next];
      await expect(service.modify(reception, '1', { departure: '2027-05-13' }, true)).resolves.toMatchObject({
        kind: 'pending',
      });
      expect(store.reservations[0]).toEqual(reservation);
    });

    it('restores everything if the waiting request cannot be saved (CA-065)', async () => {
      store.reservations = [reservation, next];
      store.createWaitlistRequest = async () => {
        throw new Error('disk full');
      };
      await expect(service.modify(admin, '1', { departure: '2027-05-13' }, true)).rejects.toThrow('disk full');
      expect(store.reservations).toEqual([reservation, next]);
    });
  });

  describe('resolving a pending change', () => {
    it('updates the reservation if a room is free again (CA-033)', async () => {
      const id = await requestExtension();
      store.reservations.pop();
      await expect(service.approve(admin, id)).resolves.toMatchObject({
        kind: 'updated',
        reservation: { departure: '2027-05-13', status: 'confirmada', baseAmountUsd: '300.00' },
      });
      expect(store.changeRequests[0]).toMatchObject({ status: 'aprobada', resolvedBy: '1' });
    });

    it('cancels and moves to the waiting list if there is still no room (CA-034)', async () => {
      const id = await requestExtension();
      await expect(service.approve(admin, id, true)).resolves.toMatchObject({
        kind: 'waitlisted',
        reservation: { status: 'cancelada' },
        request: { departure: '2027-05-13', originalReservationId: '1' },
      });
      expect(store.changeRequests[0].status).toBe('aprobada');
    });

    it('keeps the request pending if a rate is missing', async () => {
      const id = await requestExtension();
      store.reservations.pop();
      store.rates.pop();
      await expectRejection(service.approve(admin, id), 409);
    });

    it('leaves the reservation as it was when rejected, and resolves only once (PA-004)', async () => {
      const id = await requestExtension();
      await expect(service.reject(admin, id)).resolves.toMatchObject({ status: 'rechazada', resolvedBy: '1' });
      expect(store.reservations[0]).toEqual(reservation);
      await expectRejection(service.approve(admin, id), 409);
      await expectRejection(service.reject(admin, id), 409);
      await expectRejection(service.approve(admin, '9'), 404);
    });

    it('is annulled when the reservation is modified or cancelled first', async () => {
      const id = await requestExtension();
      await service.modify(reception, '1', { guests: 1 });
      expect(store.changeRequests[0].status).toBe('anulada');
      await expectRejection(service.approve(admin, id), 409);
      await service.modify(reception, '1', { departure: '2027-05-13' });
      await service.cancel(admin, '1', null);
      expect(store.changeRequests[1].status).toBe('anulada');
    });

    it('is visible to administrators and to whoever asked for it', async () => {
      const id = await requestExtension();
      await expect(service.getChangeRequest(admin, id)).resolves.toMatchObject({ id });
      await expect(service.getChangeRequest(reception, id)).resolves.toMatchObject({ id });
      await expectRejection(service.getChangeRequest({ ...reception, id: '3' }, id), 403);
    });
  });

  it('cancels only a confirmed reservation, only by an administrator, with an optional reason (RF-036)', async () => {
    await expectRejection(service.cancel(reception, '1', null), 403);
    await expect(service.cancel(admin, '1', 'Viaje suspendido')).resolves.toEqual({
      ...reservation,
      status: 'cancelada',
      cancellationReason: 'Viaje suspendido',
    });
    await expectRejection(service.cancel(admin, '1', null), 409);
  });
});
