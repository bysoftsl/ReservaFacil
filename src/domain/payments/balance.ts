import { fromCents, toCents } from '../pricing/base-amount';
import { ReservationState } from '../stay-state-machine';

export type PaymentType = 'anticipo' | 'pago_parcial' | 'pago_completo';
export type MovementType = PaymentType | 'reembolso';

/** Sums of the movements registered for a reservation. */
export interface MovementTotals {
  readonly paidUsd: string;
  readonly refundedUsd: string;
}

export interface Balance extends MovementTotals {
  readonly totalUsd: string;
  /** What the hotel holds: paid minus refunded. */
  readonly netPaidUsd: string;
  /** What can still be collected. */
  readonly pendingUsd: string;
  /** What exceeds the total, when it went down after the payment. */
  readonly creditUsd: string;
}

export type MovementRejection =
  'state_not_allowed' | 'deposit_after_check_in' | 'exceeds_pending' | 'not_the_pending_amount' | 'exceeds_net_paid';

const payableStates: readonly ReservationState[] = [
  ReservationState.Confirmed,
  ReservationState.InStay,
  ReservationState.Finalized,
];

/**
 * A cancelled reservation or a no-show has nothing pending nor in favour: there is no penalty policy, so what is
 * refunded from the net amount is decided by an administrator (PA-008).
 */
export function calculateBalance(
  status: ReservationState,
  totalUsd: string,
  { paidUsd, refundedUsd }: MovementTotals,
): Balance {
  const net = toCents(paidUsd) - toCents(refundedUsd);
  const owed = payableStates.includes(status) ? toCents(totalUsd) - net : 0n;
  return {
    totalUsd,
    paidUsd,
    refundedUsd,
    netPaidUsd: fromCents(net),
    pendingUsd: fromCents(owed > 0n ? owed : 0n),
    creditUsd: fromCents(owed < 0n ? -owed : 0n),
  };
}

/** PA-008: why the movement cannot be registered, or `null` if it can. */
export function rejectMovement(
  type: MovementType,
  amountUsd: string,
  status: ReservationState,
  balance: Balance,
): MovementRejection | null {
  const amount = toCents(amountUsd);
  if (type === 'reembolso') return amount > toCents(balance.netPaidUsd) ? 'exceeds_net_paid' : null;
  if (!payableStates.includes(status)) return 'state_not_allowed';
  if (type === 'anticipo' && status !== ReservationState.Confirmed) return 'deposit_after_check_in';
  const pending = toCents(balance.pendingUsd);
  if (amount > pending) return 'exceeds_pending';
  return type === 'pago_completo' && amount !== pending ? 'not_the_pending_amount' : null;
}
