import type { NightlyRate } from '../../../domain/pricing/base-amount';
import type { TypeAllocation } from '../../../domain/reservation/allocation';
import type { ReservationState } from '../../../domain/stay-state-machine';
import type { RoomData, RoomTypeData } from './inventory.port';

export const RESERVATIONS_PORT = Symbol('RESERVATIONS_PORT');

export interface GuestData {
  fullName: string;
  identityDocument: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
}

interface RequestedStay {
  roomTypeId: string;
  /** Assigned room of a reservation, or the specific room asked for in a waiting request. */
  roomId: string | null;
  arrival: string;
  departure: string;
  guests: number;
  guest: GuestData;
}

export interface ReservationData extends RequestedStay {
  id: string;
  status: ReservationState;
  /** Amount calculated when the reservation was confirmed; later rate changes do not alter it. */
  baseAmountUsd: string;
}

export type WaitlistState = 'en_espera' | 'confirmada';

export interface WaitlistRequestData extends RequestedStay {
  id: string;
  status: WaitlistState;
  /** ISO 8601 instant in UTC. */
  requestedAt: string;
}

export interface ReservationsTransaction {
  findRoom(id: string): Promise<RoomData | null>;
  findRoomType(id: string): Promise<RoomTypeData | null>;
  allocationOf(roomTypeId: string, today: string): Promise<TypeAllocation>;
  ratesOf(roomTypeId: string, from: string, to: string): Promise<NightlyRate[]>;
  createReservation(data: Omit<ReservationData, 'id'>): Promise<ReservationData>;
  createWaitlistRequest(data: Omit<WaitlistRequestData, 'id'>): Promise<WaitlistRequestData>;
}

export interface ReservationsPort {
  findReservation(id: string): Promise<ReservationData | null>;
  findWaitlistRequest(id: string): Promise<WaitlistRequestData | null>;
  /** Acquires the hotel inventory guard before reading or writing, and rolls back on failure. */
  transaction<T>(operation: (tx: ReservationsTransaction) => Promise<T>): Promise<T>;
}
