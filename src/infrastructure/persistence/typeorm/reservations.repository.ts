import { Injectable } from '@nestjs/common';
import { DataSource, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type {
  ChangeRequestData,
  ChangeRequestQuery,
  GuestData,
  ReservationData,
  ReservationQuery,
  ReservationsPort,
  ReservationsTransaction,
  StayOption,
  WaitlistQuery,
  WaitlistRequestData,
} from '../../../application/ports/out/reservations.port';
import { Guest } from './entities/guest.entity';
import { ReservationChangeRequest } from './entities/reservation-change-request.entity';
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

  findReservation(id: string): Promise<ReservationData | null> {
    return findReservation(this.dataSource.manager, id, false);
  }

  async listReservations({ status, after, limit }: ReservationQuery): Promise<ReservationData[]> {
    const rows = await this.dataSource.manager.find(Reservation, {
      where: { ...(status ? { status } : {}), ...(after ? { id: MoreThan(after) } : {}) },
      relations: { guest: true },
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return rows.map(toReservation);
  }

  async findChangeRequest(id: string): Promise<ChangeRequestData | null> {
    const row = await this.dataSource.manager.findOne(ReservationChangeRequest, { where: { id } });
    return row && toChangeRequest(row);
  }

  async listChangeRequests({ status, after, limit }: ChangeRequestQuery): Promise<ChangeRequestData[]> {
    const rows = await this.dataSource.manager.find(ReservationChangeRequest, {
      where: { ...(status ? { status } : {}), ...(after ? { id: MoreThan(after) } : {}) },
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return rows.map(toChangeRequest);
  }

  findWaitlistRequest(id: string): Promise<WaitlistRequestData | null> {
    return findWaitlistRequest(this.dataSource.manager, id, false);
  }

  async listWaitlistRequests({ status, after, limit }: WaitlistQuery): Promise<WaitlistRequestData[]> {
    const rows = await this.dataSource.manager.find(WaitlistRequest, {
      where: { ...(status ? { status } : {}), ...(after ? { id: MoreThan(after) } : {}) },
      relations: { guest: true },
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return rows.map(toWaitlistRequest);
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
    allocationOf: (roomTypeId, now, except) => loadAllocation(manager, roomTypeId, now, true, except),
    ratesOf: (roomTypeId, from, to) => listRates(manager, { roomTypeId, from, to }),
    async createReservation({ status, baseAmountUsd, cancellationReason, checkedInAt, checkedOutAt, ...stay }) {
      const row = manager.create(Reservation, {
        ...(await saveStay(manager, stay)),
        status,
        baseAmountUsd,
        cancellationReason,
        checkedInAt: toDate(checkedInAt),
        checkedOutAt: toDate(checkedOutAt),
      });
      return toReservation(await manager.save(Reservation, row));
    },
    async createWaitlistRequest({ status, requestedAt, originalReservationId, confirmedReservationId, ...stay }) {
      const row = manager.create(WaitlistRequest, {
        ...(await saveStay(manager, stay)),
        status,
        requestedAt: new Date(requestedAt),
        originalReservationId,
        confirmedReservationId,
      });
      return toWaitlistRequest(await manager.save(WaitlistRequest, row));
    },
    findWaitlistRequest: (id) => findWaitlistRequest(manager, id, true),
    async resolveWaitlistRequest(id, resolution) {
      await manager.update(WaitlistRequest, id, resolution);
      const updated = await findWaitlistRequest(manager, id, true);
      if (updated === null) throw new Error(`The waiting request ${id} disappeared during its update.`);
      return updated;
    },
    findReservation: (id) => findReservation(manager, id, true),
    async updateReservation(id, { arrival, departure, guests, checkedInAt, checkedOutAt, ...changes }) {
      const columns = {
        ...changes,
        arrivalOn: arrival,
        departureOn: departure,
        guestCount: guests,
        checkedInAt: checkedInAt === undefined ? undefined : toDate(checkedInAt),
        checkedOutAt: checkedOutAt === undefined ? undefined : toDate(checkedOutAt),
      };
      const defined = Object.fromEntries(Object.entries(columns).filter(([, value]) => value !== undefined));
      await manager.update(Reservation, id, defined);
      return reload(manager, id);
    },
    async updateGuest(reservationId, changes) {
      const { guestId } = await manager.findOneOrFail(Reservation, { where: { id: reservationId }, lock });
      await manager.update(Guest, guestId, changes);
      return reload(manager, reservationId);
    },
    async updateRoomState(id, operationalState) {
      await manager.update(Room, id, { operationalState });
      return manager.findOneOrFail(Room, { where: { id }, lock });
    },
    async findChangeRequest(id) {
      const row = await manager.findOne(ReservationChangeRequest, { where: { id }, lock });
      return row && toChangeRequest(row);
    },
    async findPendingChangeRequest(reservationId) {
      const where = { reservationId, status: 'pendiente' } as const;
      const row = await manager.findOne(ReservationChangeRequest, { where, lock });
      return row && toChangeRequest(row);
    },
    async createChangeRequest({ arrival, departure, guests, requestedAt, resolvedAt, ...data }) {
      const row = manager.create(ReservationChangeRequest, {
        ...data,
        arrivalOn: arrival,
        departureOn: departure,
        guestCount: guests,
        requestedAt: new Date(requestedAt),
        resolvedAt: toDate(resolvedAt),
      });
      return toChangeRequest(await manager.save(ReservationChangeRequest, row));
    },
    async resolveChangeRequest(id, { status, resolvedBy, resolvedAt }) {
      await manager.update(ReservationChangeRequest, id, {
        status,
        resolvedBy,
        resolvedAt: toDate(resolvedAt),
      });
      return toChangeRequest(await manager.findOneOrFail(ReservationChangeRequest, { where: { id }, lock }));
    },
  };
}

async function findReservation(manager: EntityManager, id: string, locking: boolean): Promise<ReservationData | null> {
  const row = await manager.findOne(Reservation, {
    where: { id },
    relations: { guest: true },
    ...(locking ? { lock } : {}),
  });
  return row && toReservation(row);
}

async function findWaitlistRequest(
  manager: EntityManager,
  id: string,
  locking: boolean,
): Promise<WaitlistRequestData | null> {
  const row = await manager.findOne(WaitlistRequest, {
    where: { id },
    relations: { guest: true },
    ...(locking ? { lock } : {}),
  });
  return row && toWaitlistRequest(row);
}

async function reload(manager: EntityManager, id: string): Promise<ReservationData> {
  const updated = await findReservation(manager, id, true);
  if (updated === null) throw new Error(`The reservation ${id} disappeared during its update.`);
  return updated;
}

function toDate(instant: string | null): Date | null {
  return instant === null ? null : new Date(instant);
}

type Stay = StayOption & { guest: GuestData };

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
  const { id, status, baseAmountUsd, cancellationReason } = row;
  return {
    id,
    ...toStay(row),
    status,
    baseAmountUsd,
    cancellationReason,
    checkedInAt: row.checkedInAt?.toISOString() ?? null,
    checkedOutAt: row.checkedOutAt?.toISOString() ?? null,
  };
}

function toWaitlistRequest(row: WaitlistRequest): WaitlistRequestData {
  const { id, status, requestedAt, originalReservationId, confirmedReservationId } = row;
  return {
    id,
    ...toStay(row),
    status,
    requestedAt: requestedAt.toISOString(),
    originalReservationId,
    confirmedReservationId,
  };
}

function toChangeRequest(row: ReservationChangeRequest): ChangeRequestData {
  return {
    id: row.id,
    reservationId: row.reservationId,
    ...toOption(row),
    status: row.status,
    requestedBy: row.requestedBy,
    requestedAt: row.requestedAt.toISOString(),
    resolvedBy: row.resolvedBy,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

function toStay(row: Reservation | WaitlistRequest): Stay {
  const { fullName, identityDocument, phone, email, notes } = row.guest;
  return { ...toOption(row), guest: { fullName, identityDocument, phone, email, notes } };
}

export function toOption(row: Reservation | WaitlistRequest | ReservationChangeRequest): StayOption {
  return {
    roomTypeId: row.roomTypeId,
    roomId: row.roomId,
    arrival: row.arrivalOn,
    departure: row.departureOn,
    guests: row.guestCount,
  };
}
