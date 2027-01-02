import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import type {
  RoomRateData,
  RoomRateQuery,
  RoomRatesPort,
  RoomRatesTransaction,
} from '../../../application/ports/out/room-rates.port';
import { withAudit } from './audit-change';
import { RoomRate } from './entities/room-rate.entity';
import { RoomType } from './entities/room-type.entity';
import { rejectDuplicates } from './reject-duplicates';

@Injectable()
export class TypeOrmRoomRatesRepository implements RoomRatesPort {
  constructor(private readonly dataSource: DataSource) {}

  async find(id: string): Promise<RoomRateData | null> {
    const row = await this.dataSource.manager.findOne(RoomRate, { where: { id } });
    return row && toRate(row);
  }

  list(query: RoomRateQuery): Promise<RoomRateData[]> {
    return listRates(this.dataSource.manager, query);
  }

  async updateAmount(id: string, amountUsd: string): Promise<void> {
    await this.dataSource.transaction((manager) =>
      withAudit(manager, () => manager.update(RoomRate, id, { amountUsd })),
    );
  }

  transaction<T>(operation: (rates: RoomRatesTransaction) => Promise<T>): Promise<T> {
    return this.dataSource.transaction('REPEATABLE READ', (manager) => {
      const rates: RoomRatesTransaction = {
        lockRoomType: (id) =>
          manager.findOne(RoomType, {
            select: { id: true, active: true },
            where: { id },
            lock: { mode: 'pessimistic_write' },
          }),
        list: (query) => listRates(manager, query),
        create: async (nights) => {
          const rows = await rejectDuplicates(
            manager.save(RoomRate, manager.create(RoomRate, nights)),
            'Ya existe una tarifa para ese tipo y noche.',
          );
          return rows.map(toRate);
        },
        updateAmounts: async (ids, amountUsd) => {
          await manager.update(RoomRate, { id: In(ids) }, { amountUsd });
        },
      };
      return withAudit(manager, () => operation(rates));
    });
  }
}

export async function listRates(manager: EntityManager, query: RoomRateQuery): Promise<RoomRateData[]> {
  const { roomTypeId, from, to, after, limit } = query;
  const rates = manager
    .createQueryBuilder(RoomRate, 'rate')
    .where('rate.roomTypeId = :roomTypeId', { roomTypeId })
    .orderBy('rate.night', 'ASC');
  if (from !== undefined) rates.andWhere('rate.night >= :from', { from });
  if (to !== undefined) rates.andWhere('rate.night < :to', { to });
  if (after !== undefined) rates.andWhere('rate.night > :after', { after });
  if (limit !== undefined) rates.take(limit);
  return (await rates.getMany()).map(toRate);
}

function toRate({ id, roomTypeId, night, amountUsd }: RoomRate): RoomRateData {
  return { id, roomTypeId, night, amountUsd };
}
