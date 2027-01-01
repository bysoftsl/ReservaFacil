import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AvailabilityPort, RoomTypeAvailabilityData } from '../../../application/ports/out/availability.port';
import type { RoomTypeData } from '../../../application/ports/out/inventory.port';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';
import { RoomType } from './entities/room-type.entity';
import { loadAllocation } from './load-allocation';

@Injectable()
export class TypeOrmAvailabilityRepository implements AvailabilityPort {
  constructor(private readonly dataSource: DataSource) {}

  findRoomType(id: string): Promise<RoomTypeData | null> {
    return this.dataSource.manager.findOne(RoomType, { where: { id } });
  }

  load(now: HotelMoment, roomTypeId?: string): Promise<RoomTypeAvailabilityData[]> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const types = await manager.find(RoomType, {
        where: { active: true, ...(roomTypeId === undefined ? {} : { id: roomTypeId }) },
        order: { id: 'ASC' },
      });
      const result: RoomTypeAvailabilityData[] = [];
      for (const type of types) {
        const allocation = await loadAllocation(manager, type.id, now, false);
        result.push({ type, rooms: allocation.rooms, allocation });
      }
      return result;
    });
  }
}
