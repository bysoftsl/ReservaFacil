import type { TypeAllocation } from '../../../domain/reservation/allocation';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';
import type { RoomState } from '../../../domain/stay-state-machine';

export const INVENTORY_PORT = Symbol('INVENTORY_PORT');

export interface RoomTypeData {
  id: string;
  name: string;
  description: string | null;
  maxCapacity: number;
  active: boolean;
}

export interface RoomData {
  id: string;
  number: string;
  roomTypeId: string;
  capacity: number;
  location: string;
  description: string | null;
  active: boolean;
  operationalState: RoomState;
}

export interface RoomBlockData {
  id: string;
  roomId: string;
  startsOn: string;
  endsOn: string | null;
  releasedAt: string | null;
}

export type InventoryWrite<T extends { id: string }> = Omit<T, 'id'> & { id?: string };

export interface InventoryPageRequest {
  limit: number;
  after?: string;
}

/** `vigente` is a block that is neither released nor finished, even if it has not started. */
export type RoomBlockStatus = 'vigente' | 'cerrado';

export interface RoomBlockQuery extends InventoryPageRequest {
  roomId?: string;
  status?: RoomBlockStatus;
}

interface InventoryReader {
  findRoomType(id: string): Promise<RoomTypeData | null>;
  findRoom(id: string): Promise<RoomData | null>;
  findBlock(id: string): Promise<RoomBlockData | null>;
  listRoomTypes(page: InventoryPageRequest): Promise<RoomTypeData[]>;
  listRooms(page: InventoryPageRequest): Promise<RoomData[]>;
  /** `today` decides which blocks have finished. */
  listBlocks(query: RoomBlockQuery, today: string): Promise<RoomBlockData[]>;
}

export interface InventoryTransaction extends InventoryReader {
  roomsWithType(roomTypeId: string): Promise<RoomData[]>;
  /** Active rooms of the type, with the blocks and commitments in force from `now` on. */
  allocationOf(roomTypeId: string, now: HotelMoment): Promise<TypeAllocation>;
  saveRoomType(data: InventoryWrite<RoomTypeData>): Promise<RoomTypeData>;
  saveRoom(data: InventoryWrite<RoomData>): Promise<RoomData>;
  saveBlock(data: InventoryWrite<RoomBlockData>): Promise<RoomBlockData>;
}

export interface InventoryPort extends InventoryReader {
  // Acquires the hotel inventory guard before reading or writing, and rolls back on failure.
  transaction<T>(operation: (inventory: InventoryTransaction) => Promise<T>): Promise<T>;
}
