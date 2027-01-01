import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import type {
  InventoryPageRequest,
  InventoryPort,
  InventoryTransaction,
  InventoryWrite,
  RoomBlockData,
  RoomData,
  RoomTypeData,
} from '../../../application/ports/out/inventory.port';
import { AvailabilityGuard } from './entities/availability-guard.entity';
import { RoomBlock } from './entities/room-block.entity';
import { RoomType } from './entities/room-type.entity';
import { Room } from './entities/room.entity';

class InventoryStore implements InventoryTransaction {
  constructor(
    protected readonly manager: EntityManager,
    private readonly locking: boolean,
  ) {}

  private get lock() {
    return this.locking ? ({ mode: 'pessimistic_write' } as const) : undefined;
  }

  async findRoomType(id: string): Promise<RoomTypeData | null> {
    const row = await this.manager.findOne(RoomType, { where: { id }, lock: this.lock });
    return row && toRoomType(row);
  }

  async findRoom(id: string): Promise<RoomData | null> {
    const row = await this.manager.findOne(Room, { where: { id }, lock: this.lock });
    return row && toRoom(row);
  }

  async findBlock(id: string): Promise<RoomBlockData | null> {
    const row = await this.manager.findOne(RoomBlock, { where: { id }, lock: this.lock });
    return row && toBlock(row);
  }

  async listRoomTypes({ limit, after }: InventoryPageRequest): Promise<RoomTypeData[]> {
    const query = this.manager
      .createQueryBuilder(RoomType, 'type')
      .orderBy('type.id', 'ASC')
      .take(limit + 1);
    if (after) query.where('type.id > :after', { after });
    return (await query.getMany()).map(toRoomType);
  }

  async listRooms({ limit, after }: InventoryPageRequest): Promise<RoomData[]> {
    const query = this.manager
      .createQueryBuilder(Room, 'room')
      .orderBy('room.id', 'ASC')
      .take(limit + 1);
    if (after) query.where('room.id > :after', { after });
    return (await query.getMany()).map(toRoom);
  }

  async roomsWithType(roomTypeId: string): Promise<RoomData[]> {
    const query = this.manager.createQueryBuilder(Room, 'room').where('room.roomTypeId = :roomTypeId', { roomTypeId });
    if (this.locking) query.setLock('pessimistic_write');
    return (await query.getMany()).map(toRoom);
  }

  async saveRoomType(data: InventoryWrite<RoomTypeData>): Promise<RoomTypeData> {
    return toRoomType(
      await rejectDuplicates(
        this.manager.save(RoomType, this.manager.create(RoomType, data)),
        'Ya existe un tipo de habitacion con ese nombre.',
      ),
    );
  }

  async saveRoom(data: InventoryWrite<RoomData>): Promise<RoomData> {
    return toRoom(
      await rejectDuplicates(
        this.manager.save(Room, this.manager.create(Room, data)),
        'Ya existe una habitacion con ese numero.',
      ),
    );
  }

  async saveBlock(data: InventoryWrite<RoomBlockData>): Promise<RoomBlockData> {
    const row = this.manager.create(RoomBlock, {
      ...data,
      releasedAt: data.releasedAt === null ? null : new Date(data.releasedAt),
    });
    return toBlock(await this.manager.save(RoomBlock, row));
  }
}

@Injectable()
export class TypeOrmInventoryRepository extends InventoryStore implements InventoryPort {
  constructor(private readonly dataSource: DataSource) {
    super(dataSource.manager, false);
  }

  async transaction<T>(operation: (inventory: InventoryTransaction) => Promise<T>): Promise<T> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const guard = await manager.findOne(AvailabilityGuard, {
        where: { id: '1' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!guard) throw new Error('The inventory guard row (id=1) is missing.');
      return operation(new InventoryStore(manager, true));
    });
  }
}

async function rejectDuplicates<T>(write: Promise<T>, message: string): Promise<T> {
  try {
    return await write;
  } catch (error: unknown) {
    if (error instanceof QueryFailedError && error.driverError.code === 'ER_DUP_ENTRY') {
      throw new ConflictException(message);
    }
    throw error;
  }
}

function toRoomType(row: RoomType): RoomTypeData {
  const { id, name, description, maxCapacity, active } = row;
  return { id, name, description, maxCapacity, active };
}

function toRoom(row: Room): RoomData {
  const { id, number, roomTypeId, capacity, location, description, active, operationalState } = row;
  return { id, number, roomTypeId, capacity, location, description, active, operationalState };
}

function toBlock(row: RoomBlock): RoomBlockData {
  return {
    id: row.id,
    roomId: row.roomId,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    releasedAt: row.releasedAt?.toISOString() ?? null,
  };
}
