import { describe, expect, it } from '@jest/globals';
import { ReservationState } from '../stay-state-machine';
import { calculateBalance, rejectMovement } from './balance';
import type { MovementRejection, MovementType } from './balance';

const { Confirmed, InStay, Finalized, NoShow, Cancelled } = ReservationState;

describe('calculateBalance', () => {
  it.each([
    ['nothing paid', Confirmed, '0.00', '0.00', '0.00', '200.00', '0.00'],
    ['partly paid', InStay, '50.10', '0.00', '50.10', '149.90', '0.00'],
    ['a refund makes the amount pending again', Finalized, '200.00', '30.00', '170.00', '30.00', '0.00'],
    ['paid more than a total that went down', Confirmed, '250.00', '0.00', '250.00', '0.00', '50.00'],
    ['cancelled', Cancelled, '80.00', '30.00', '50.00', '0.00', '0.00'],
    ['no-show without payments', NoShow, '0.00', '0.00', '0.00', '0.00', '0.00'],
  ])('%s', (_name, status, paidUsd, refundedUsd, netPaidUsd, pendingUsd, creditUsd) => {
    expect(calculateBalance(status, '200.00', { paidUsd, refundedUsd })).toEqual({
      totalUsd: '200.00',
      paidUsd,
      refundedUsd,
      netPaidUsd,
      pendingUsd,
      creditUsd,
    });
  });
});

describe('rejectMovement', () => {
  // 200 total and 80 paid: 120 pending.
  it.each<[MovementType, string, ReservationState, MovementRejection | null]>([
    ['anticipo', '120.00', Confirmed, null],
    ['anticipo', '120.01', Confirmed, 'exceeds_pending'],
    ['anticipo', '10.00', InStay, 'deposit_after_check_in'],
    ['anticipo', '10.00', Finalized, 'deposit_after_check_in'],
    ['pago_parcial', '120.00', InStay, null],
    ['pago_parcial', '120.01', InStay, 'exceeds_pending'],
    ['pago_parcial', '10.00', Finalized, null],
    ['pago_completo', '120.00', Finalized, null],
    ['pago_completo', '119.99', Confirmed, 'not_the_pending_amount'],
    ['pago_completo', '120.01', Confirmed, 'exceeds_pending'],
    ['pago_parcial', '10.00', Cancelled, 'state_not_allowed'],
    ['pago_completo', '10.00', NoShow, 'state_not_allowed'],
    ['reembolso', '80.00', Confirmed, null],
    ['reembolso', '80.00', Cancelled, null],
    ['reembolso', '80.00', NoShow, null],
    ['reembolso', '80.01', Finalized, 'exceeds_net_paid'],
  ])('%s of %s with the reservation "%s": %s', (type, amount, status, expected) => {
    const balance = calculateBalance(status, '200.00', { paidUsd: '80.00', refundedUsd: '0.00' });
    expect(rejectMovement(type, amount, status, balance)).toBe(expected);
  });
});
