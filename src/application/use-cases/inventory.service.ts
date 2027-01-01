import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { RoomState, StaffRole } from '../../domain/stay-state-machine';
import { INVENTORY_PORT, INVENTORY_TEST_WRITES } from '../ports/out/inventory.port';
import type {
  InventoryPageRequest,
  InventoryPort,
  RoomBlockData,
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
    @Inject(INVENTORY_TEST_WRITES) private readonly allowRestrictedWrites: boolean,
    private readonly transitions: ChangeStayStateUseCase,
  ) {}

  listRoomTypes(page: InventoryPageRequest): Promise<RoomTypeData[]> {
    return this.inventory.listRoomTypes(page);
  }

  listRooms(page: InventoryPageRequest): Promise<RoomData[]> {
    return this.inventory.listRooms(page);
  }

  async getRoomType(id: string): Promise<RoomTypeData> {
    return requireRecord(await this.inventory.findRoomType(id), 'Tipo de habitacion');
  }

  async getRoom(id: string): Promise<RoomData> {
    return requireRecord(await this.inventory.findRoom(id), 'Habitacion');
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
      const current = requireRecord(await tx.findRoomType(id), 'Tipo de habitacion');
      const updated = {
        ...current,
        name: input.name ?? current.name,
        description: input.description === undefined ? current.description : input.description,
        maxCapacity: input.maxCapacity ?? current.maxCapacity,
        active: input.active ?? current.active,
      };
      if ((current.active && !updated.active) || updated.maxCapacity < current.maxCapacity) {
        this.assertRestrictedWrites();
      }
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
      const type = requireRecord(await tx.findRoomType(input.roomTypeId), 'Tipo de habitacion');
      if (!type.active) throw new ConflictException('El tipo de habitacion esta desactivado.');
      validateCapacity(input.capacity, type.maxCapacity);
      const result = this.transitions.execute(role, {
        action: 'register-room',
        room: null,
        target: input.operationalState,
      });
      if (!result.ok) throw new UnprocessableEntityException('El estado inicial de la habitacion no esta permitido.');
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
      const current = requireRecord(await tx.findRoom(id), 'Habitacion');
      const updated = {
        ...current,
        number: input.number ?? current.number,
        roomTypeId: input.roomTypeId ?? current.roomTypeId,
        capacity: input.capacity ?? current.capacity,
        location: input.location ?? current.location,
        description: input.description === undefined ? current.description : input.description,
        active: input.active ?? current.active,
      };
      if (
        (current.active && !updated.active) ||
        updated.capacity < current.capacity ||
        updated.roomTypeId !== current.roomTypeId
      ) {
        this.assertRestrictedWrites();
      }
      const type = requireRecord(await tx.findRoomType(updated.roomTypeId), 'Tipo de habitacion');
      if (!type.active && (updated.roomTypeId !== current.roomTypeId || (!current.active && updated.active))) {
        throw new ConflictException('El tipo de habitacion esta desactivado.');
      }
      validateCapacity(updated.capacity, type.maxCapacity);
      return tx.saveRoom(updated);
    });
  }

  changeRoomState(id: string, role: StaffRole, target: RoomState): Promise<RoomData> {
    return this.inventory.transaction(async (tx) => {
      const room = requireRecord(await tx.findRoom(id), 'Habitacion');
      if (!room.active) throw new ConflictException('La habitacion esta desactivada.');
      const result = this.transitions.execute(role, {
        action: 'change-room-state',
        room: room.operationalState,
        target,
      });
      if (!result.ok) throw new ConflictException('La transicion de estado operativo no esta permitida.');
      if (result.changes.room === undefined) throw new Error('The room transition did not return a room state.');
      return tx.saveRoom({ ...room, operationalState: result.changes.room });
    });
  }

  createBlock(roomId: string, input: CreateBlock): Promise<RoomBlockData> {
    return this.inventory.transaction(async (tx) => {
      requireRecord(await tx.findRoom(roomId), 'Habitacion');
      const endsOn = input.endsOn ?? null;
      validateInterval(input.startsOn, endsOn);
      this.assertRestrictedWrites();
      return tx.saveBlock({ roomId, startsOn: input.startsOn, endsOn, releasedAt: null });
    });
  }

  updateBlock(id: string, input: Partial<CreateBlock>): Promise<RoomBlockData> {
    return this.inventory.transaction(async (tx) => {
      const block = requireRecord(await tx.findBlock(id), 'Bloqueo');
      if (block.releasedAt !== null) throw new ConflictException('No se puede modificar un bloqueo liberado.');
      const startsOn = input.startsOn ?? block.startsOn;
      const endsOn = input.endsOn === undefined ? block.endsOn : input.endsOn;
      validateInterval(startsOn, endsOn);
      this.assertRestrictedWrites();
      return tx.saveBlock({ ...block, startsOn, endsOn });
    });
  }

  async releaseBlock(id: string): Promise<void> {
    await this.inventory.transaction(async (tx) => {
      const block = requireRecord(await tx.findBlock(id), 'Bloqueo');
      if (block.releasedAt === null) await tx.saveBlock({ ...block, releasedAt: new Date().toISOString() });
    });
  }

  private assertRestrictedWrites(): void {
    if (!this.allowRestrictedWrites) {
      throw new ConflictException('Operacion deshabilitada hasta implementar RF-065 en la Tarea 8.');
    }
  }
}

function requireRecord<T>(record: T | null, resource: string): T {
  if (record === null) throw new NotFoundException(`${resource} no encontrado.`);
  return record;
}

function validateCapacity(capacity: number, maxCapacity: number): void {
  if (capacity > maxCapacity) throw new UnprocessableEntityException('La capacidad supera el maximo del tipo.');
}

function validateInterval(startsOn: string, endsOn: string | null): void {
  if (endsOn !== null && endsOn <= startsOn) {
    throw new UnprocessableEntityException('endsOn debe ser posterior a startsOn.');
  }
}
