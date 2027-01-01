import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import { planStayTransition, ReservationState, RoomState } from '../../domain/stay-state-machine';
import type { ChangeRequestData, ReservationData } from '../ports/out/reservations.port';
import { FakeReservations } from '../testing/fake-reservations';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { StaysService } from './stays.service';

const staff = { id: '2', role: 'recepcionista' as const };
const guest = { fullName: 'Ana Vera', identityDocument: '0912345678', phone: '099', email: null, notes: null };
const reservation: ReservationData = {
  id: '1',
  arrival: '2027-05-10',
  departure: '2027-05-12',
  guests: 2,
  guest,
  roomTypeId: '1',
  roomId: '10',
  status: ReservationState.Confirmed,
  baseAmountUsd: '220.00',
  totalUsd: '220.00',
  cancellationReason: null,
  checkedInAt: null,
  checkedOutAt: null,
};
const pendingChange: ChangeRequestData = {
  id: '1',
  reservationId: '1',
  roomTypeId: '1',
  roomId: '10',
  arrival: '2027-05-10',
  departure: '2027-05-13',
  guests: 2,
  status: 'pendiente',
  requestedBy: '2',
  requestedAt: '2027-05-09T10:00:00.000Z',
  resolvedBy: null,
  resolvedAt: null,
};

describe('StaysService', () => {
  let store: FakeReservations;
  let service: StaysService;
  let now: { date: string; time: string };

  beforeEach(() => {
    store = new FakeReservations();
    store.reservations = [reservation];
    store.room = { ...store.room, operationalState: RoomState.Ready };
    now = { date: '2027-05-10', time: '15:00' };
    const transitions = new ChangeStayStateUseCase({ validateTransition: planStayTransition });
    service = new StaysService(store, { now: () => now }, transitions);
  });

  const given = (status: ReservationState, room: RoomState, change: Partial<ReservationData> = {}) => {
    store.reservations = [{ ...reservation, status, ...change }];
    store.room = { ...store.room, operationalState: room };
  };

  async function expectRejection(operation: () => Promise<unknown>, status: number): Promise<void> {
    const before = structuredClone([store.room, store.reservations, store.changeRequests]);
    const error = await operation().then(
      () => undefined,
      (reason: unknown) => reason as HttpException,
    );
    expect(error?.getStatus()).toBe(status);
    expect([store.room, store.reservations, store.changeRequests]).toEqual(before);
  }

  describe('check-in', () => {
    it('occupies the room and annuls a pending change (CA-063)', async () => {
      store.changeRequests = [pendingChange];
      await expect(service.checkIn(staff, '1', false)).resolves.toEqual({
        reservation: { ...reservation, status: 'en_estancia', checkedInAt: expect.any(String) },
        room: { ...store.room, operationalState: 'ocupada' },
      });
      expect(store.changeRequests).toMatchObject([{ status: 'anulada', resolvedBy: '2' }]);
    });

    it('needs an authorisation before 15:00 (CA-076)', async () => {
      now.time = '14:59';
      await expectRejection(() => service.checkIn(staff, '1', false), 409);
      await expect(service.checkIn(staff, '1', true)).resolves.toMatchObject({
        reservation: { status: 'en_estancia', arrival: '2027-05-10', departure: '2027-05-12' },
      });
    });

    it.each(['2027-05-09', '2027-05-11'])('rejects another day, even as early: %s (CA-077)', async (date) => {
      now.date = date;
      await expectRejection(() => service.checkIn(staff, '1', true), 409);
    });

    it('needs an assigned room that is ready (CA-041, CA-042)', async () => {
      given(ReservationState.Confirmed, RoomState.Ready, { roomId: null });
      await expectRejection(() => service.checkIn(staff, '1', false), 409);
      for (const state of Object.values(RoomState).filter((value) => value !== RoomState.Ready)) {
        given(ReservationState.Confirmed, state);
        await expectRejection(() => service.checkIn(staff, '1', false), 409);
      }
      await expectRejection(() => service.checkIn(staff, '9', false), 404);
    });
  });

  describe('check-out', () => {
    it.each([RoomState.PendingCleaning, RoomState.Cleaning])('leaves the room in "%s" (CA-043)', async (target) => {
      given(ReservationState.InStay, RoomState.Occupied);
      await expect(service.checkOut(staff, '1', target)).resolves.toMatchObject({
        reservation: { status: 'finalizada', checkedOutAt: expect.any(String) },
        room: { operationalState: target },
      });
    });

    it.each(['2027-05-10', '2027-05-11', '2027-05-14'])(
      'keeps the dates and the amount when leaving on %s (CA-080)',
      async (date) => {
        given(ReservationState.InStay, RoomState.Occupied);
        now.date = date;
        const { reservation: finished } = await service.checkOut(staff, '1', RoomState.Cleaning);
        expect(finished).toMatchObject({ arrival: '2027-05-10', departure: '2027-05-12', baseAmountUsd: '220.00' });
        await expect(store.allocationOf('1', now)).resolves.toMatchObject({ stays: [] });
      },
    );

    it.each([RoomState.Ready, RoomState.Occupied, RoomState.OutOfService])(
      'rejects leaving the room in "%s" (CA-093)',
      async (target) => {
        given(ReservationState.InStay, RoomState.Occupied);
        await expectRejection(() => service.checkOut(staff, '1', target), 409);
      },
    );
  });

  describe('no-show', () => {
    it('releases the nights from 22:00 on, without touching the room (CA-083)', async () => {
      store.changeRequests = [pendingChange];
      now.time = '21:59';
      await expectRejection(() => service.confirmNoShow(staff, '1'), 409);
      now.time = '22:00';
      const room = store.room;
      await expect(service.confirmNoShow(staff, '1')).resolves.toEqual({ ...reservation, status: 'no_se_presento' });
      expect(store.room).toEqual(room);
      expect(store.changeRequests[0].status).toBe('anulada');
      await expect(store.allocationOf('1', now)).resolves.toMatchObject({ stays: [] });
    });
  });

  it('rejects every operation that does not match the state (CA-092)', async () => {
    now.time = '22:00';
    const operations = {
      checkIn: () => service.checkIn(staff, '1', true),
      checkOut: () => service.checkOut(staff, '1', RoomState.Cleaning),
      confirmNoShow: () => service.confirmNoShow(staff, '1'),
      updateGuest: () => service.updateGuest('1', { phone: '1' }),
    };
    const allowed: Record<ReservationState, string[]> = {
      [ReservationState.Confirmed]: ['checkIn', 'confirmNoShow', 'updateGuest'],
      [ReservationState.InStay]: ['checkOut', 'updateGuest'],
      [ReservationState.Finalized]: [],
      [ReservationState.NoShow]: [],
      [ReservationState.Cancelled]: [],
    };
    for (const status of Object.values(ReservationState)) {
      for (const [name, operation] of Object.entries(operations)) {
        if (allowed[status].includes(name)) continue;
        given(status, status === ReservationState.InStay ? RoomState.Occupied : RoomState.Ready);
        await expectRejection(operation, 409);
      }
    }
  });

  it('corrects only the given guest data and keeps a pending change', async () => {
    store.changeRequests = [pendingChange];
    await expect(service.updateGuest('1', { fullName: 'Ana Vera Ruiz', phone: null })).resolves.toEqual({
      ...reservation,
      guest: { ...guest, fullName: 'Ana Vera Ruiz', phone: null },
    });
    expect(store.changeRequests).toEqual([pendingChange]);
  });
});
