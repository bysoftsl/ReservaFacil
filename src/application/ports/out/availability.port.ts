import type { TypeAllocation } from '../../../domain/reservation/allocation';
import type { RoomData, RoomTypeData } from './inventory.port';

export const AVAILABILITY_PORT = Symbol('AVAILABILITY_PORT');

export interface RoomTypeAvailabilityData {
  readonly type: RoomTypeData;
  /** Active rooms of the type. */
  readonly rooms: readonly RoomData[];
  readonly allocation: TypeAllocation;
}

export interface AvailabilityPort {
  findRoomType(id: string): Promise<RoomTypeData | null>;
  /** Active types with the blocks and commitments that are still in force on `today`, read from one snapshot. */
  load(today: string, roomTypeId?: string): Promise<RoomTypeAvailabilityData[]>;
}
