import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type {
  GuestData,
  ReservationData,
  ReservationsPort,
  ReservationsTransaction,
  WaitlistRequestData,
} from '../../../application/ports/out/reservations.port';
import { Guest } from './entities/guest.entity';
import { Reservation } from './entities/reservation.entity';
import { RoomType } from './entities/room-type.entity';
import { Room } from './entities/room.entity';
import { WaitlistRequest } from './entities/waitlist-request.entity';
import { inventoryTransaction } from './inventory-transaction';
import { loadAllocation } from './load-allocation';
import { listRates } from './room-rates.repository';

const lock = { mode: 'pessimistic_write' } as const;

@Injectable()
export class TypeOrmReservationsRepository implements ReservationsPort {
  constructor(private readonly dataSource: DataSource) {}

  async findReservation(id: string): Promise<ReservationData | null> {
    const row = await this.dataSource.manager.findOne(Reservation, { where: { id }, relations: { guest: true } });
    return row && toReservation(row);
  }

  async findWaitlistRequest(id: string): Promise<WaitlistRequestData | null> {
    const row = await this.dataSource.manager.findOne(WaitlistRequest, { where: { id }, relations: { guest: true } });
    return row && toWaitlistRequest(row);
  }

  transaction<T>(operation: (tx: ReservationsTransaction) => Promise<T>): Promise<T> {
    return inventoryTransaction(this.dataSource, (manager) => operation(bindTransaction(manager)));
  }
}

// Everything goes through the transaction's own connection: asking the pool for another one while holding the
// inventory guard could wait forever for the requests that are waiting for that guard.
function bindTransaction(manager: EntityManager): ReservationsTransaction {
  return {
    findRoom: (id) => manager.findOne(Room, { where: { id }, lock }),
    findRoomType: (id) => manager.findOne(RoomType, { where: { id }, lock }),
    allocationOf: (roomTypeId, today) => loadAllocation(manager, roomTypeId, today, true),
    ratesOf: (roomTypeId, from, to) => listRates(manager, { roomTypeId, from, to }),
    async createReservation({ status, baseAmountUsd, ...stay }) {
      const row = manager.create(Reservation, { ...(await saveStay(manager, stay)), status, baseAmountUsd });
      return toReservation(await manager.save(Reservation, row));
    },
    async createWaitlistRequest({ status, requestedAt, ...stay }) {
      const row = manager.create(WaitlistRequest, {
        ...(await saveStay(manager, stay)),
        status,
        requestedAt: new Date(requestedAt),
      });
      return toWaitlistRequest(await manager.save(WaitlistRequest, row));
    },
  };
}

type Stay = Omit<ReservationData, 'id' | 'status' | 'baseAmountUsd'>;

// Each request keeps its own copy of the guest data, so a later one never changes what was registered before.
async function saveStay(manager: EntityManager, { guest, arrival, departure, guests, roomTypeId, roomId }: Stay) {
  const savedGuest = await manager.save(Guest, manager.create(Guest, guest));
  return {
    guestId: savedGuest.id,
    guest: savedGuest,
    roomTypeId,
    roomId,
    arrivalOn: arrival,
    departureOn: departure,
    guestCount: guests,
  };
}

function toReservation(row: Reservation): ReservationData {
  return { id: row.id, ...toStay(row), status: row.status, baseAmountUsd: row.baseAmountUsd };
}

function toWaitlistRequest(row: WaitlistRequest): WaitlistRequestData {
  return { id: row.id, ...toStay(row), status: row.status, requestedAt: row.requestedAt.toISOString() };
}

function toStay(row: Reservation | WaitlistRequest): Stay {
  const { fullName, identityDocument, phone, email, notes } = row.guest;
  const guest: GuestData = { fullName, identityDocument, phone, email, notes };
  return {
    roomTypeId: row.roomTypeId,
    roomId: row.roomId,
    arrival: row.arrivalOn,
    departure: row.departureOn,
    guests: row.guestCount,
    guest,
  };
}
