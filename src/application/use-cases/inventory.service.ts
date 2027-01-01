import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { canAllocate } from '../../domain/reservation/allocation';
import { RoomState } from '../../domain/stay-state-machine';
import type { StaffRole } from '../../domain/stay-state-machine';
import { HOTEL_CALENDAR_PORT } from '../ports/out/hotel-calendar.port';
import type { HotelCalendarPort } from '../ports/out/hotel-calendar.port';
import { INVENTORY_PORT } from '../ports/out/inventory.port';
import type {
  InventoryPageRequest,
  InventoryPort,
  InventoryTransaction,
  RoomBlockData,
  RoomBlockQuery,
  RoomData,
  RoomTypeData,
} from '../ports/out/inventory.port';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';

type CreateRoomType = Pick<RoomTypeData, 'name' | 'maxCapacity'> & { description?: string | null };
type UpdateRoomType = Partial<Omit<RoomTypeData, 'id'>>;
type CreateRoom = Omit<RoomData, 'id' | 'active' | 'description'> & { description?: string | null };
type UpdateRoom = Partial<Omit<RoomData, 'id' | 'operationalState'>>;
type CreateBlock = { startsOn: string; endsOn?: string | null };

@Injectable()
export class InventoryService {
  constructor(
    @Inject(INVENTORY_PORT) private readonly inventory: InventoryPort,
    @Inject(HOTEL_CALENDAR_PORT) private readonly calendar: HotelCalendarPort,
    private readonly transitions: ChangeStayStateUseCase,
  ) {}

  listRoomTypes(page: InventoryPageRequest): Promise<RoomTypeData[]> {
    return this.inventory.listRoomTypes(page);
  }

  listRooms(page: InventoryPageRequest): Promise<RoomData[]> {
    return this.inventory.listRooms(page);
  }

  /** RF-076. */
  listBlocks(query: RoomBlockQuery): Promise<RoomBlockData[]> {
    return this.inventory.listBlocks(query, this.calendar.now().date);
  }

  async getRoomType(id: string): Promise<RoomTypeData> {
    return requireRecord(await this.inventory.findRoomType(id), 'Tipo de habitación');
  }

  async getRoom(id: string): Promise<RoomData> {
    return requireRecord(await this.inventory.findRoom(id), 'Habitación');
  }

  async getBlock(id: string): Promise<RoomBlockData> {
    return requireRecord(await this.inventory.findBlock(id), 'Bloqueo');
  }

  createRoomType(input: CreateRoomType): Promise<RoomTypeData> {
    return this.inventory.transaction((tx) =>
      tx.saveRoomType({ ...input, description: input.description ?? null, active: true }),
    );
  }

  updateRoomType(id: string, input: UpdateRoomType): Promise<RoomTypeData> {
    return this.inventory.transaction(async (tx) => {
      const current = requireRecord(await tx.findRoomType(id), 'Tipo de habitación');
      const updated = {
        ...current,
        name: input.name ?? current.name,
        description: input.description === undefined ? current.description : input.description,
        maxCapacity: input.maxCapacity ?? current.maxCapacity,
        active: input.active ?? current.active,
      };
      // Rooms are not touched here, so the type of a committed room stays active and with enough capacity (RF-065).
      if (current.active && !updated.active) {
        const rooms = await tx.roomsWithType(id);
        if (rooms.some((room) => room.active)) {
          throw new ConflictException('No se puede desactivar un tipo con habitaciones activas.');
        }
      }
      if (updated.maxCapacity < current.maxCapacity) {
        const rooms = await tx.roomsWithType(id);
        if (rooms.some((room) => room.capacity > updated.maxCapacity)) {
          throw new UnprocessableEntityException(
            'La capacidad del tipo no puede ser inferior a la de sus habitaciones.',
          );
        }
      }
      return tx.saveRoomType(updated);
    });
  }

  createRoom(role: StaffRole, input: CreateRoom): Promise<RoomData> {
    return this.inventory.transaction(async (tx) => {
      const type = requireRecord(await tx.findRoomType(input.roomTypeId), 'Tipo de habitación');
      if (!type.active) throw new ConflictException('El tipo de habitación está desactivado.');
      validateCapacity(input.capacity, type.maxCapacity);
      const result = this.transitions.execute(role, {
        action: 'register-room',
        room: null,
        target: input.operationalState,
      });
      if (!result.ok) throw new UnprocessableEntityException('El estado inicial de la habitación no está permitido.');
      if (result.changes.room === undefined) throw new Error('The room transition did not return a room state.');
      return tx.saveRoom({
        ...input,
        description: input.description ?? null,
        active: true,
        operationalState: result.changes.room,
      });
    });
  }

  updateRoom(id: string, input: UpdateRoom): Promise<RoomData> {
    return this.inventory.transaction(async (tx) => {
      const current = requireRecord(await tx.findRoom(id), 'Habitación');
      const updated = {
        ...current,
        number: input.number ?? current.number,
        roomTypeId: input.roomTypeId ?? current.roomTypeId,
        capacity: input.capacity ?? current.capacity,
        location: input.location ?? current.location,
        description: input.description === undefined ? current.description : input.description,
        active: input.active ?? current.active,
      };
      // A guest can stay past the reserved nights, when no commitment holds the room any more.
      if (
        current.operationalState === RoomState.Occupied &&
        (!updated.active || updated.roomTypeId !== current.roomTypeId)
      ) {
        throw new ConflictException('No se puede desactivar ni cambiar de tipo una habitación ocupada.');
      }
      const type = requireRecord(await tx.findRoomType(updated.roomTypeId), 'Tipo de habitación');
      if (!type.active && (updated.roomTypeId !== current.roomTypeId || (!current.active && updated.active))) {
        throw new ConflictException('El tipo de habitación está desactivado.');
      }
      validateCapacity(updated.capacity, type.maxCapacity);
      const saved = await tx.saveRoom(updated);
      if (
        (current.active && !updated.active) ||
        updated.capacity < current.capacity ||
        updated.roomTypeId !== current.roomTypeId
      ) {
        await this.assertCommitmentsFit(tx, current.roomTypeId);
      }
      return saved;
    });
  }

  changeRoomState(id: string, role: StaffRole, target: RoomState): Promise<RoomData> {
    return this.inventory.transaction(async (tx) => {
      const room = requireRecord(await tx.findRoom(id), 'Habitación');
      if (!room.active) throw new ConflictException('La habitación está desactivada.');
      const result = this.transitions.execute(role, {
        action: 'change-room-state',
        room: room.operationalState,
        target,
      });
      if (!result.ok) {
        if (result.reason === 'role_not_allowed') {
          throw new ForbiddenException('Solo un administrador puede poner o quitar el estado fuera de servicio.');
        }
        throw new ConflictException('La transición de estado operativo no está permitida.');
      }
      if (result.changes.room === undefined) throw new Error('The room transition did not return a room state.');
      return tx.saveRoom({ ...room, operationalState: result.changes.room });
    });
  }

  createBlock(roomId: string, input: CreateBlock): Promise<RoomBlockData> {
    return this.inventory.transaction(async (tx) => {
      const room = requireRecord(await tx.findRoom(roomId), 'Habitación');
      const endsOn = input.endsOn ?? null;
      validateInterval(input.startsOn, endsOn);
      this.assertBlockStart(input.startsOn);
      const block = await tx.saveBlock({ roomId, startsOn: input.startsOn, endsOn, releasedAt: null });
      await this.assertCommitmentsFit(tx, room.roomTypeId);
      return block;
    });
  }

  updateBlock(id: string, input: Partial<CreateBlock>): Promise<RoomBlockData> {
    return this.inventory.transaction(async (tx) => {
      const block = requireRecord(await tx.findBlock(id), 'Bloqueo');
      if (block.releasedAt !== null) throw new ConflictException('No se puede modificar un bloqueo liberado.');
      const startsOn = input.startsOn ?? block.startsOn;
      const endsOn = input.endsOn === undefined ? block.endsOn : input.endsOn;
      validateInterval(startsOn, endsOn);
      if (startsOn !== block.startsOn) this.assertBlockStart(startsOn);
      const room = requireRecord(await tx.findRoom(block.roomId), 'Habitación');
      const saved = await tx.saveBlock({ ...block, startsOn, endsOn });
      await this.assertCommitmentsFit(tx, room.roomTypeId);
      return saved;
    });
  }

  async releaseBlock(id: string): Promise<void> {
    await this.inventory.transaction(async (tx) => {
      const block = requireRecord(await tx.findBlock(id), 'Bloqueo');
      if (block.releasedAt === null) await tx.saveBlock({ ...block, releasedAt: new Date().toISOString() });
    });
  }

  // RF-065: runs on the data already changed by the transaction, so a rejection also rolls the change back.
  private async assertCommitmentsFit(tx: InventoryTransaction, roomTypeId: string): Promise<void> {
    if (!canAllocate(await tx.allocationOf(roomTypeId, this.calendar.now()))) {
      throw new ConflictException('El cambio dejaría sin habitación compatible a una reserva confirmada.');
    }
  }

  private assertBlockStart(startsOn: string): void {
    if (startsOn < this.calendar.now().date) {
      throw new UnprocessableEntityException('El bloqueo no puede empezar en una fecha pasada.');
    }
  }
}

function requireRecord<T>(record: T | null, resource: string): T {
  if (record === null) throw new NotFoundException(`${resource} no encontrado.`);
  return record;
}

function validateCapacity(capacity: number, maxCapacity: number): void {
  if (capacity > maxCapacity) throw new UnprocessableEntityException('La capacidad supera el máximo del tipo.');
}

function validateInterval(startsOn: string, endsOn: string | null): void {
  if (endsOn !== null && endsOn <= startsOn) {
    throw new UnprocessableEntityException('endsOn debe ser posterior a startsOn.');
  }
}
