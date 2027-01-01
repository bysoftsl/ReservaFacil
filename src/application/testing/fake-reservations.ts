import type { NightlyRate } from '../../domain/pricing/base-amount';
import type { PricingRule, StayPrice } from '../../domain/pricing/stay-price';
import type { TypeAllocation } from '../../domain/reservation/allocation';
import type { HotelMoment } from '../../domain/reservation/hotel-moment';
import { ReservationState, RoomState } from '../../domain/stay-state-machine';
import type { RoomData, RoomTypeData } from '../ports/out/inventory.port';
import type {
  ChangeRequestData,
  GuestData,
  PriceVersionData,
  ReservationData,
  ReservationsPort,
  ReservationsTransaction,
  WaitlistRequestData,
} from '../ports/out/reservations.port';

/** In-memory reservations for unit tests: one type with one room, and the same rollback as the real adapter. */
export class FakeReservations implements ReservationsPort, ReservationsTransaction {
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
  rules: PricingRule[] = [];
  prices: PriceVersionData[] = [];
  reservations: ReservationData[] = [];
  waitlist: WaitlistRequestData[] = [];
  changeRequests: ChangeRequestData[] = [];

  findReservation = async (id: string) => this.reservations.find((row) => row.id === id) ?? null;
  findWaitlistRequest = async (id: string) => this.waitlist.find((row) => row.id === id) ?? null;
  findChangeRequest = async (id: string) => this.changeRequests.find((row) => row.id === id) ?? null;
  findPendingChangeRequest = async (id: string) =>
    this.changeRequests.find((row) => row.reservationId === id && row.status === 'pendiente') ?? null;
  listWaitlistRequests = async () => this.waitlist;
  resolveWaitlistRequest = async (id: string, resolution: Partial<WaitlistRequestData>) =>
    patch(this.waitlist, id, resolution);
  listReservations = async () => this.reservations;
  listChangeRequests = async () => this.changeRequests;
  findRoom = async (id: string) => (id === this.room.id ? this.room : null);
  findRoomType = async (id: string) => (id === this.type.id ? this.type : null);
  allocationOf = async (_type: string, _now: HotelMoment, except?: string) => ({
    rooms: [this.room],
    blocks: this.blocks,
    stays: this.reservations.filter(
      ({ id, status }) => id !== except && [ReservationState.Confirmed, ReservationState.InStay].includes(status),
    ),
  });
  ratesOf = async () => this.rates;
  activePricingRules = async () => this.rules;
  listPrices = async () => this.prices;
  addPrice = async (_reservationId: string, price: StayPrice) => {
    append(this.prices, { ...price, version: this.prices.length + 1, createdAt: new Date().toISOString() });
  };

  createReservation = async (data: Omit<ReservationData, 'id'>) => append(this.reservations, data);
  createWaitlistRequest = async (data: Omit<WaitlistRequestData, 'id'>) => append(this.waitlist, data);
  createChangeRequest = async (data: Omit<ChangeRequestData, 'id'>) => append(this.changeRequests, data);
  updateReservation = async (id: string, changes: Partial<ReservationData>) => patch(this.reservations, id, changes);
  updateGuest = async (id: string, changes: Partial<GuestData>) => {
    const { guest } = this.reservations.find((row) => row.id === id) as ReservationData;
    return patch(this.reservations, id, { guest: { ...guest, ...changes } });
  };
  updateRoomState = async (_id: string, operationalState: RoomState) =>
    (this.room = { ...this.room, operationalState });
  resolveChangeRequest = async (id: string, resolution: Partial<ChangeRequestData>) =>
    patch(this.changeRequests, id, resolution);

  async transaction<T>(operation: (tx: ReservationsTransaction) => Promise<T>): Promise<T> {
    const { room, prices, reservations, waitlist, changeRequests } = this;
    const before = {
      room,
      prices: [...prices],
      reservations: [...reservations],
      waitlist: [...waitlist],
      changeRequests: [...changeRequests],
    };
    try {
      return await operation(this);
    } catch (error: unknown) {
      Object.assign(this, before);
      throw error;
    }
  }
}

function append<T extends { id: string }>(rows: T[], data: Omit<T, 'id'>): T {
  const row = { ...data, id: String(rows.length + 1) } as T;
  rows.push(row);
  return row;
}

function patch<T extends { id: string }>(rows: T[], id: string, changes: Partial<T>): T {
  const index = rows.findIndex((row) => row.id === id);
  rows[index] = { ...rows[index], ...changes };
  return rows[index];
}
