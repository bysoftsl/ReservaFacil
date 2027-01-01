import { Injectable } from '@nestjs/common';
import { DataSource, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type { InventoryPageRequest } from '../../../application/ports/out/inventory.port';
import type {
  ChangeRequestData,
  ChangeRequestQuery,
  GuestData,
  MovementData,
  PriceVersionData,
  ReservationData,
  ReservationQuery,
  ReservationsPort,
  ReservationsTransaction,
  StayOption,
  WaitlistQuery,
  WaitlistRequestData,
} from '../../../application/ports/out/reservations.port';
import type { MovementTotals } from '../../../domain/payments/balance';
import { Guest } from './entities/guest.entity';
import { PaymentMovement } from './entities/payment-movement.entity';
import { ReservationChangeRequest } from './entities/reservation-change-request.entity';
import { ReservationPriceLine } from './entities/reservation-price-line.entity';
import { ReservationPrice } from './entities/reservation-price.entity';
import { Reservation } from './entities/reservation.entity';
import { RoomType } from './entities/room-type.entity';
import { Room } from './entities/room.entity';
import { WaitlistRequest } from './entities/waitlist-request.entity';
import { inventoryTransaction } from './inventory-transaction';
import { loadAllocation } from './load-allocation';
import { listActiveRules, readRuleValue } from './pricing-rules.repository';
import { listRates } from './room-rates.repository';

const lock = { mode: 'pessimistic_write' } as const;

const reservationFilters: Record<keyof Omit<ReservationQuery, 'limit' | 'text'>, string> = {
  after: 'reservation.id > :after',
  status: 'reservation.status = :status',
  arrivalFrom: 'reservation.arrivalOn >= :arrivalFrom',
  arrivalTo: 'reservation.arrivalOn <= :arrivalTo',
  departureFrom: 'reservation.departureOn >= :departureFrom',
  departureTo: 'reservation.departureOn <= :departureTo',
};

@Injectable()
export class TypeOrmReservationsRepository implements ReservationsPort {
  constructor(private readonly dataSource: DataSource) {}

  findReservation(id: string): Promise<ReservationData | null> {
    return findReservation(this.dataSource.manager, id, false);
  }

  async listReservations({ limit, text, ...filters }: ReservationQuery): Promise<ReservationData[]> {
    const query = this.dataSource.manager
      .createQueryBuilder(Reservation, 'reservation')
      .innerJoinAndSelect('reservation.guest', 'guest')
      .orderBy('reservation.id', 'ASC')
      .limit(limit + 1);
    for (const [name, condition] of Object.entries(reservationFilters)) {
      const value = filters[name as keyof typeof filters];
      if (value !== undefined) query.andWhere(condition, { [name]: value });
    }
    const words = text?.trim().split(/\s+/) ?? [];
    if (words.length > 0) query.leftJoin('reservation.room', 'room');
    for (const [index, word] of words.entries()) {
      query.andWhere(
        `(guest.fullName LIKE :part${index} ESCAPE '!' OR guest.identityDocument LIKE :part${index} ESCAPE '!' OR room.number = :word${index})`,
        { [`part${index}`]: `%${word.replace(/[!%_]/g, '!$&')}%`, [`word${index}`]: word },
      );
    }
    return (await query.getMany()).map(toReservation);
  }

  movementTotals(reservationId: string): Promise<MovementTotals> {
    return movementTotals(this.dataSource.manager, reservationId);
  }

  async listMovements(reservationId: string, { after, limit }: InventoryPageRequest): Promise<MovementData[]> {
    const rows = await this.dataSource.manager.find(PaymentMovement, {
      where: { reservationId, ...(after ? { id: MoreThan(after) } : {}) },
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return rows.map(toMovement);
  }

  async findMovement(reservationId: string, id: string): Promise<MovementData | null> {
    const row = await this.dataSource.manager.findOne(PaymentMovement, { where: { id, reservationId } });
    return row && toMovement(row);
  }

  async listPrices(reservationId: string, { after, limit }: InventoryPageRequest): Promise<PriceVersionData[]> {
    const rows = await this.dataSource.manager.find(ReservationPrice, {
      where: { reservationId, ...(after ? { id: MoreThan(after) } : {}) },
      relations: { lines: true },
      // Ordering by the lines here would make `take` count lines instead of prices.
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return rows.map(toPriceVersion);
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
    activePricingRules: () => listActiveRules(manager),
    movementTotals: (reservationId) => movementTotals(manager, reservationId),
    async createMovement({ recordedAt, ...data }) {
      const row = manager.create(PaymentMovement, { ...data, recordedAt: new Date(recordedAt) });
      return toMovement(await manager.save(PaymentMovement, row));
    },
    async addPrice(reservationId, { nights, baseAmountUsd, concepts, totalUsd }) {
      const version = (await manager.maximum(ReservationPrice, 'version', { reservationId })) ?? 0;
      const price = await manager.save(
        ReservationPrice,
        manager.create(ReservationPrice, {
          reservationId,
          version: version + 1,
          createdAt: new Date(),
          baseAmountUsd,
          totalUsd,
        }),
      );
      const lines = [...nights.map((night) => ({ kind: 'noche' as const, ...night })), ...concepts];
      await manager.insert(
        ReservationPriceLine,
        lines.map((line, position) => ({ ...line, priceId: price.id, position })),
      );
    },
    async createReservation({
      status,
      baseAmountUsd,
      totalUsd,
      cancellationReason,
      checkedInAt,
      checkedOutAt,
      ...stay
    }) {
      const row = manager.create(Reservation, {
        ...(await saveStay(manager, stay)),
        status,
        baseAmountUsd,
        totalUsd,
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
  const { id, status, baseAmountUsd, totalUsd, cancellationReason } = row;
  return {
    id,
    ...toStay(row),
    status,
    baseAmountUsd,
    totalUsd,
    cancellationReason,
    checkedInAt: row.checkedInAt?.toISOString() ?? null,
    checkedOutAt: row.checkedOutAt?.toISOString() ?? null,
  };
}

/** Added by the database, which returns the exact decimals as strings. */
async function movementTotals(manager: EntityManager, reservationId: string): Promise<MovementTotals> {
  const totals = await manager
    .createQueryBuilder(PaymentMovement, 'movement')
    .select("COALESCE(SUM(CASE WHEN movement.type <> 'reembolso' THEN movement.amountUsd END), 0.00)", 'paidUsd')
    .addSelect("COALESCE(SUM(CASE WHEN movement.type = 'reembolso' THEN movement.amountUsd END), 0.00)", 'refundedUsd')
    .where('movement.reservationId = :reservationId', { reservationId })
    .getRawOne<MovementTotals>();
  if (!totals) throw new Error('The movements could not be added.');
  return { paidUsd: totals.paidUsd, refundedUsd: totals.refundedUsd };
}

function toMovement(row: PaymentMovement): MovementData {
  const { id, reservationId, type, amountUsd, method, reference, reason, recordedBy, recordedAt } = row;
  return {
    id,
    reservationId,
    type,
    amountUsd,
    method,
    reference,
    reason,
    recordedBy,
    recordedAt: recordedAt.toISOString(),
  };
}

function toPriceVersion(row: ReservationPrice): PriceVersionData {
  const { id, version, createdAt, baseAmountUsd, totalUsd } = row;
  const lines = [...row.lines].sort((a, b) => a.position - b.position);
  return {
    id,
    version,
    createdAt: createdAt.toISOString(),
    nights: lines.flatMap(({ night, amountUsd }) => (night === null ? [] : [{ night, amountUsd }])),
    baseAmountUsd,
    concepts: lines.flatMap(({ kind, ruleId, name, mode, value, appliesToCharges, amountUsd }) => {
      if (kind === 'noche') return [];
      if (ruleId === null || name === null || mode === null || value === null || appliesToCharges === null) {
        throw new Error(`The price ${id} has an incomplete concept.`);
      }
      return [{ ruleId, kind, name, mode, value: readRuleValue(mode, value), appliesToCharges, amountUsd }];
    }),
    totalUsd,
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
