import type { NightlyRate } from '../../../domain/pricing/base-amount';
import type { PricingRule, StayPrice } from '../../../domain/pricing/stay-price';
import type { MovementTotals, MovementType } from '../../../domain/payments/balance';
import type { TypeAllocation } from '../../../domain/reservation/allocation';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';
import type { ReservationState, RoomState } from '../../../domain/stay-state-machine';
import type { InventoryPageRequest, RoomData, RoomTypeData } from './inventory.port';

export const RESERVATIONS_PORT = Symbol('RESERVATIONS_PORT');

export interface GuestData {
  fullName: string;
  identityDocument: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
}

/** What is reserved or asked for: dates, guests and a type, with or without a specific room. */
export interface StayOption {
  roomTypeId: string;
  roomId: string | null;
  arrival: string;
  departure: string;
  guests: number;
}

interface RequestedStay extends StayOption {
  guest: GuestData;
}

export interface ReservationData extends RequestedStay {
  id: string;
  status: ReservationState;
  /** Amount calculated when the reservation was confirmed; later rate changes do not alter it. */
  baseAmountUsd: string;
  /** Base amount plus the charges and taxes in force at that moment. */
  totalUsd: string;
  cancellationReason: string | null;
  /** ISO 8601 instants in UTC. */
  checkedInAt: string | null;
  checkedOutAt: string | null;
}

/** One of the calculations accepted for a reservation. None is ever modified; the last one is in force. */
export interface PriceVersionData extends StayPrice {
  id: string;
  version: number;
  /** ISO 8601 instant in UTC. */
  createdAt: string;
}

export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'otro';

/** Money that changed hands outside the API. A movement is never modified nor deleted. */
export interface MovementData {
  id: string;
  reservationId: string;
  type: MovementType;
  amountUsd: string;
  method: PaymentMethod;
  reference: string | null;
  /** Always present in a refund. */
  reason: string | null;
  recordedBy: string;
  /** ISO 8601 instant in UTC. */
  recordedAt: string;
}

export type WaitlistState = 'en_espera' | 'confirmada' | 'vencida' | 'retirada';

export interface WaitlistRequestData extends RequestedStay {
  id: string;
  status: WaitlistState;
  /** ISO 8601 instant in UTC. */
  requestedAt: string;
  /** Reservation cancelled to wait for this option (RF-034, RF-035). */
  originalReservationId: string | null;
  /** Reservation created when the request was confirmed (RF-039). */
  confirmedReservationId: string | null;
}

export type ChangeRequestState = 'pendiente' | 'aprobada' | 'rechazada' | 'anulada';

export interface ChangeRequestData extends StayOption {
  id: string;
  reservationId: string;
  status: ChangeRequestState;
  requestedBy: string;
  requestedAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

/** Every limit is a hotel date and is included. */
export interface ReservationQuery extends InventoryPageRequest {
  status?: ReservationState;
  arrivalFrom?: string;
  arrivalTo?: string;
  departureFrom?: string;
  departureTo?: string;
  /** Each word has to be in the name or the identity document of the guest, or be the number of the room. */
  text?: string;
}

export interface WaitlistQuery extends InventoryPageRequest {
  status?: WaitlistState;
}

export interface ChangeRequestQuery extends InventoryPageRequest {
  status?: ChangeRequestState;
}

export interface ReservationsTransaction {
  findRoom(id: string): Promise<RoomData | null>;
  findRoomType(id: string): Promise<RoomTypeData | null>;
  /** Leaves out the nights of `exceptReservationId`, when the reservation being changed must not compete with itself. */
  allocationOf(roomTypeId: string, now: HotelMoment, exceptReservationId?: string): Promise<TypeAllocation>;
  ratesOf(roomTypeId: string, from: string, to: string): Promise<NightlyRate[]>;
  activePricingRules(): Promise<PricingRule[]>;
  movementTotals(reservationId: string): Promise<MovementTotals>;
  createMovement(data: Omit<MovementData, 'id'>): Promise<MovementData>;
  /** Adds the next version of the price of the reservation. */
  addPrice(reservationId: string, price: StayPrice): Promise<void>;
  createReservation(data: Omit<ReservationData, 'id'>): Promise<ReservationData>;
  createWaitlistRequest(data: Omit<WaitlistRequestData, 'id'>): Promise<WaitlistRequestData>;
  findWaitlistRequest(id: string): Promise<WaitlistRequestData | null>;
  resolveWaitlistRequest(
    id: string,
    resolution: Pick<WaitlistRequestData, 'status' | 'confirmedReservationId'>,
  ): Promise<WaitlistRequestData>;
  findReservation(id: string): Promise<ReservationData | null>;
  updateReservation(id: string, changes: Partial<Omit<ReservationData, 'id' | 'guest'>>): Promise<ReservationData>;
  updateGuest(reservationId: string, changes: Partial<GuestData>): Promise<ReservationData>;
  updateRoomState(id: string, state: RoomState): Promise<RoomData>;
  findChangeRequest(id: string): Promise<ChangeRequestData | null>;
  findPendingChangeRequest(reservationId: string): Promise<ChangeRequestData | null>;
  createChangeRequest(data: Omit<ChangeRequestData, 'id'>): Promise<ChangeRequestData>;
  resolveChangeRequest(
    id: string,
    resolution: Pick<ChangeRequestData, 'status' | 'resolvedBy' | 'resolvedAt'>,
  ): Promise<ChangeRequestData>;
}

export interface ReservationsPort {
  listReservations(query: ReservationQuery): Promise<ReservationData[]>;
  listWaitlistRequests(query: WaitlistQuery): Promise<WaitlistRequestData[]>;
  listChangeRequests(query: ChangeRequestQuery): Promise<ChangeRequestData[]>;
  findChangeRequest(id: string): Promise<ChangeRequestData | null>;
  findReservation(id: string): Promise<ReservationData | null>;
  movementTotals(reservationId: string): Promise<MovementTotals>;
  listMovements(reservationId: string, page: InventoryPageRequest): Promise<MovementData[]>;
  findMovement(reservationId: string, id: string): Promise<MovementData | null>;
  listPrices(reservationId: string, page: InventoryPageRequest): Promise<PriceVersionData[]>;
  findWaitlistRequest(id: string): Promise<WaitlistRequestData | null>;
  /** Acquires the hotel inventory guard before reading or writing, and rolls back on failure. */
  transaction<T>(operation: (tx: ReservationsTransaction) => Promise<T>): Promise<T>;
}
