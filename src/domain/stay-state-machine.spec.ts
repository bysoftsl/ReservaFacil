import { describe, expect, it } from '@jest/globals';
import { planStayTransition, ReservationState, RoomState } from './stay-state-machine';
import type { StaffRole } from './stay-state-machine';

const roles: StaffRole[] = ['administrador', 'recepcionista'];
const roomStates = Object.values(RoomState);
const reservationStates = Object.values(ReservationState);
const invalid = { ok: false, reason: 'invalid_state_transition' };

// Every combination is checked against the tables of docs/spec.md, section 6, so a new transition cannot slip in.
describe('room states (RF-014-bis)', () => {
  const allowed = [
    [RoomState.Ready, RoomState.PendingCleaning],
    [RoomState.PendingCleaning, RoomState.Cleaning],
    [RoomState.Cleaning, RoomState.PendingCleaning],
    [RoomState.Cleaning, RoomState.Ready],
  ].map(String);
  // PA-003
  const onlyAdministrator = [
    [RoomState.Ready, RoomState.OutOfService],
    [RoomState.PendingCleaning, RoomState.OutOfService],
    [RoomState.Cleaning, RoomState.OutOfService],
    [RoomState.OutOfService, RoomState.PendingCleaning],
  ].map(String);

  const cases = roles.flatMap((role) =>
    roomStates.flatMap((room) => roomStates.map((target) => ({ role, room, target }))),
  );

  it.each(cases)('$role: $room -> $target', ({ role, room, target }) => {
    const result = planStayTransition(role, { action: 'change-room-state', room, target });
    if (role === 'recepcionista' && [room, target].includes(RoomState.OutOfService)) {
      expect(result).toEqual({ ok: false, reason: 'role_not_allowed' });
      return;
    }
    const permitted = [...allowed, ...onlyAdministrator].includes(String([room, target]));
    expect(result).toEqual(permitted ? { ok: true, changes: { room: target } } : invalid);
  });

  it.each(roomStates)('registers a room as "%s" only when the initial state is allowed', (target) => {
    const permitted = [RoomState.Ready, RoomState.PendingCleaning, RoomState.Cleaning].includes(target);

    expect(planStayTransition('administrador', { action: 'register-room', room: null, target })).toEqual(
      permitted ? { ok: true, changes: { room: target } } : { ok: false, reason: 'invalid_initial_state' },
    );
    expect(planStayTransition('recepcionista', { action: 'register-room', room: null, target })).toEqual({
      ok: false,
      reason: 'role_not_allowed',
    });
  });
});

describe('reservation states (RF-063-bis)', () => {
  describe.each(roles)('%s', (role) => {
    it.each(reservationStates)('check-in from "%s" needs a confirmed reservation and a ready room', (reservation) => {
      for (const assignedRoom of [null, ...roomStates]) {
        const permitted = reservation === ReservationState.Confirmed && assignedRoom === RoomState.Ready;
        expect(planStayTransition(role, { action: 'check-in', reservation, assignedRoom })).toEqual(
          permitted
            ? { ok: true, changes: { reservation: ReservationState.InStay, room: RoomState.Occupied } }
            : invalid,
        );
      }
    });

    it.each(reservationStates)(
      'check-out from "%s" needs a stay, an occupied room and a cleaning state',
      (reservation) => {
        for (const assignedRoom of [null, ...roomStates]) {
          for (const target of roomStates) {
            const permitted =
              reservation === ReservationState.InStay &&
              assignedRoom === RoomState.Occupied &&
              [RoomState.PendingCleaning, RoomState.Cleaning].includes(target);
            expect(planStayTransition(role, { action: 'check-out', reservation, assignedRoom, target })).toEqual(
              permitted ? { ok: true, changes: { reservation: ReservationState.Finalized, room: target } } : invalid,
            );
          }
        }
      },
    );

    it.each(reservationStates)('a no-show from "%s" needs a confirmed reservation', (reservation) => {
      expect(planStayTransition(role, { action: 'confirm-no-show', reservation })).toEqual(
        reservation === ReservationState.Confirmed
          ? { ok: true, changes: { reservation: ReservationState.NoShow } }
          : invalid,
      );
    });

    it.each(reservationStates)('an existing reservation in "%s" cannot be confirmed again', (reservation) => {
      expect(planStayTransition(role, { action: 'confirm-reservation', reservation })).toEqual(invalid);
    });
  });

  it.each(reservationStates)('only an administrator cancels, and only from confirmed (from "%s")', (reservation) => {
    expect(planStayTransition('administrador', { action: 'cancel', reservation })).toEqual(
      reservation === ReservationState.Confirmed
        ? { ok: true, changes: { reservation: ReservationState.Cancelled } }
        : invalid,
    );
    expect(planStayTransition('recepcionista', { action: 'cancel', reservation })).toEqual({
      ok: false,
      reason: 'role_not_allowed',
    });
  });
});
