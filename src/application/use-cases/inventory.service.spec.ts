import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { HttpException } from '@nestjs/common';
import type { CommittedStay } from '../../domain/reservation/allocation';
import { planStayTransition, RoomState } from '../../domain/stay-state-machine';
import type {
  InventoryPort,
  InventoryTransaction,
  InventoryWrite,
  RoomBlockData,
  RoomData,
  RoomTypeData,
} from '../ports/out/inventory.port';
import { ChangeStayStateUseCase } from './change-stay-state.use-case';
import { InventoryService } from './inventory.service';

// In-memory port that counts writes, so every rejection can also prove that nothing was saved.
class FakeInventory implements InventoryPort {
  types = new Map<string, RoomTypeData>();
  rooms = new Map<string, RoomData>();
  blocks = new Map<string, RoomBlockData>();
  stays: (CommittedStay & { roomTypeId: string })[] = [];
  writes = 0;
  private nextId = 100;

  async transaction<T>(operation: (inventory: InventoryTransaction) => Promise<T>): Promise<T> {
    const before = [new Map(this.types), new Map(this.rooms), new Map(this.blocks), this.writes] as const;
    try {
      return await operation(this);
    } catch (error: unknown) {
      [this.types, this.rooms, this.blocks, this.writes] = before;
      throw error;
    }
  }
  allocationOf = async (id: string) => ({
    rooms: [...this.rooms.values()].filter((room) => room.roomTypeId === id && room.active),
    blocks: [...this.blocks.values()].filter((block) => block.releasedAt === null),
    stays: this.stays.filter((stay) => stay.roomTypeId === id),
  });
  findRoomType = async (id: string) => this.types.get(id) ?? null;
  findRoom = async (id: string) => this.rooms.get(id) ?? null;
  findBlock = async (id: string) => this.blocks.get(id) ?? null;
  listRoomTypes = async () => [...this.types.values()];
  listRooms = async () => [...this.rooms.values()];
  listBlocks = jest.fn<InventoryPort['listBlocks']>(async () => [...this.blocks.values()]);
  roomsWithType = async (id: string) => [...this.rooms.values()].filter((room) => room.roomTypeId === id);
  saveRoomType = async (data: InventoryWrite<RoomTypeData>) => this.save(this.types, data);
  saveRoom = async (data: InventoryWrite<RoomData>) => this.save(this.rooms, data);
  saveBlock = async (data: InventoryWrite<RoomBlockData>) => this.save(this.blocks, data);

  private save<T extends { id: string }>(store: Map<string, T>, data: InventoryWrite<T>): T {
    this.writes += 1;
    const row = { ...data, id: data.id ?? String(this.nextId++) } as T;
    store.set(row.id, row);
    return row;
  }
}

const type: RoomTypeData = { id: '1', name: 'Doble', description: 'Dos camas', maxCapacity: 4, active: true };
const room: RoomData = {
  id: '10',
  number: '101',
  roomTypeId: '1',
  capacity: 2,
  location: 'Planta 1',
  description: 'Vista al rio',
  active: true,
  operationalState: RoomState.Ready,
};
const block: RoomBlockData = { id: '20', roomId: '10', startsOn: '2027-01-10', endsOn: '2027-01-12', releasedAt: null };
const newRoom = {
  number: '102',
  roomTypeId: '1',
  capacity: 2,
  location: 'Planta 1',
  operationalState: RoomState.Ready,
};

describe('InventoryService', () => {
  let store: FakeInventory;
  let service: InventoryService;

  beforeEach(() => {
    store = new FakeInventory();
    store.types.set(type.id, type);
    store.rooms.set(room.id, room);
    store.blocks.set(block.id, block);
    const transitions = new ChangeStayStateUseCase({ validateTransition: planStayTransition });
    service = new InventoryService(store, { now: () => ({ date: '2027-01-05', time: '10:00' }) }, transitions);
  });

  async function expectRejection(operation: Promise<unknown>, status: number, message?: RegExp): Promise<void> {
    const error = await operation.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(status);
    if (message) expect((error as HttpException).message).toMatch(message);
    expect(store.writes).toBe(0);
  }

  describe('room types', () => {
    it('creates an active type (RF-007)', async () => {
      await expect(service.createRoomType({ name: 'Suite', maxCapacity: 3 })).resolves.toMatchObject({
        name: 'Suite',
        description: null,
        maxCapacity: 3,
        active: true,
      });
    });

    it('changes only the submitted fields (RF-008)', async () => {
      await expect(service.updateRoomType('1', { name: 'Doble superior' })).resolves.toEqual({
        ...type,
        name: 'Doble superior',
      });
      await expect(service.updateRoomType('1', { description: null })).resolves.toMatchObject({ description: null });
    });

    it('allows raising the capacity but never below that of its rooms', async () => {
      await expect(service.updateRoomType('1', { maxCapacity: 5 })).resolves.toMatchObject({ maxCapacity: 5 });
      store.writes = 0;
      await expectRejection(service.updateRoomType('1', { maxCapacity: 1 }), 422);
      await expect(service.updateRoomType('1', { maxCapacity: 2 })).resolves.toMatchObject({ maxCapacity: 2 });
    });
  });

  it('deactivates a type only when none of its rooms is active', async () => {
    await expectRejection(service.updateRoomType('1', { active: false }), 409, /habitaciones activas/);
    store.rooms.set('10', { ...room, active: false });
    await expect(service.updateRoomType('1', { active: false })).resolves.toMatchObject({ active: false });
  });

  it('lists blocks as of the date of the hotel (RF-076)', async () => {
    const query = { limit: 5, roomId: '10', status: 'vigente' } as const;
    await expect(service.listBlocks(query)).resolves.toEqual([block]);
    expect(store.listBlocks).toHaveBeenCalledWith(query, '2027-01-05');
  });

  describe('rooms', () => {
    it('does not change the operational state of an inactive room', async () => {
      store.rooms.set('10', { ...room, active: false });
      await expectRejection(
        service.changeRoomState('10', 'administrador', RoomState.PendingCleaning),
        409,
        /desactivada/,
      );
    });

    it('registers a room with its data (RF-010)', async () => {
      await expect(service.createRoom('administrador', newRoom)).resolves.toMatchObject({
        ...newRoom,
        description: null,
        active: true,
      });
    });

    it.each([RoomState.Occupied, RoomState.OutOfService])('rejects "%s" as initial state (CA-095)', (state) =>
      expectRejection(service.createRoom('administrador', { ...newRoom, operationalState: state }), 422),
    );

    it('accepts the capacity of the type and rejects one more guest', async () => {
      await expectRejection(service.createRoom('administrador', { ...newRoom, capacity: 5 }), 422);
      await expectRejection(service.updateRoom('10', { capacity: 5 }), 422);
      await expect(service.createRoom('administrador', { ...newRoom, capacity: 4 })).resolves.toMatchObject({
        capacity: 4,
      });
    });

    it('rejects an unknown or inactive type', async () => {
      await expectRejection(service.createRoom('administrador', { ...newRoom, roomTypeId: '9' }), 404);
      store.types.set('1', { ...type, active: false });
      await expectRejection(service.createRoom('administrador', newRoom), 409);
    });

    it('changes only the submitted fields and never the operational state (RF-011)', async () => {
      await expect(service.updateRoom('10', { description: 'Renovada' })).resolves.toEqual({
        ...room,
        description: 'Renovada',
      });
      const smuggled = { location: 'Planta 2', operationalState: RoomState.Occupied };
      await expect(service.updateRoom('10', smuggled)).resolves.toMatchObject({
        location: 'Planta 2',
        operationalState: RoomState.Ready,
      });
    });

    it('follows the cleaning cycle and rejects shortcuts (RF-014, CA-014, CA-091)', async () => {
      await expectRejection(service.changeRoomState('10', 'recepcionista', RoomState.Occupied), 409);
      for (const state of [RoomState.PendingCleaning, RoomState.Cleaning, RoomState.Ready]) {
        await expect(service.changeRoomState('10', 'recepcionista', state)).resolves.toEqual({
          ...room,
          operationalState: state,
        });
      }
    });

    it('only lets an administrator put the room out of service and bring it back (PA-003)', async () => {
      const { OutOfService, PendingCleaning, Ready } = RoomState;
      await expectRejection(service.changeRoomState('10', 'recepcionista', OutOfService), 403);
      store.rooms.set('10', { ...room, operationalState: OutOfService });
      await expectRejection(service.changeRoomState('10', 'recepcionista', PendingCleaning), 403);
      await expectRejection(service.changeRoomState('10', 'administrador', Ready), 409);
      await expect(service.changeRoomState('10', 'administrador', PendingCleaning)).resolves.toMatchObject({
        operationalState: PendingCleaning,
      });
      await expect(service.changeRoomState('10', 'administrador', OutOfService)).resolves.toEqual({
        ...room,
        operationalState: OutOfService,
      });
    });
  });

  describe('changes that could affect commitments (RF-065)', () => {
    const changes: [string, (inventory: InventoryService) => Promise<unknown>][] = [
      ['deactivating the room', (inventory) => inventory.updateRoom('10', { active: false })],
      ['reducing its capacity', (inventory) => inventory.updateRoom('10', { capacity: 1 })],
      ['moving it to another type', (inventory) => inventory.updateRoom('10', { roomTypeId: '2' })],
      [
        'blocking it for one night',
        (inventory) => inventory.createBlock('10', { startsOn: '2027-02-02', endsOn: '2027-02-03' }),
      ],
      ['blocking it indefinitely', (inventory) => inventory.createBlock('10', { startsOn: '2027-01-15' })],
      ['extending a block', (inventory) => inventory.updateBlock('20', { endsOn: null })],
    ];
    const stay = { roomTypeId: '1', guests: 2, arrival: '2027-02-01', departure: '2027-02-04' };

    beforeEach(() => {
      store.types.set('2', { ...type, id: '2', name: 'Suite' });
    });

    it.each(changes)('%s is rejected for an assigned reservation (CA-072)', async (_name, change) => {
      store.stays = [{ ...stay, roomId: '10' }];
      store.rooms.set('11', { ...room, id: '11', number: '102' });
      const before = [new Map(store.rooms), new Map(store.blocks)];
      await expectRejection(change(service), 409, /reserva confirmada/);
      expect([store.rooms, store.blocks]).toEqual(before);
    });

    it.each(changes)(
      '%s is rejected if it takes the only room of an unassigned reservation (CA-073), and allowed with another (CA-074)',
      async (_name, change) => {
        store.stays = [{ ...stay, roomId: null }];
        await expectRejection(change(service), 409, /reserva confirmada/);
        store.rooms.set('11', { ...room, id: '11', number: '102' });
        await change(service);
        expect(store.writes).toBe(1);
      },
    );

    it('allows a block on other dates and changes without an effect on commitments', async () => {
      store.stays = [{ ...stay, roomId: '10' }];
      await service.createBlock('10', { startsOn: '2027-02-04' });
      await service.updateRoom('10', { description: 'Renovada' });
      expect(store.writes).toBe(2);
    });
  });

  it('neither deactivates an occupied room nor changes its type, even without commitments', async () => {
    store.rooms.set('10', { ...room, operationalState: RoomState.Occupied });
    store.types.set('2', { ...type, id: '2', name: 'Suite' });
    await expectRejection(service.updateRoom('10', { active: false }), 409, /ocupada/);
    await expectRejection(service.updateRoom('10', { roomTypeId: '2' }), 409, /ocupada/);
    await expect(service.updateRoom('10', { location: 'Planta 2' })).resolves.toMatchObject({ location: 'Planta 2' });
  });

  describe('blocks', () => {
    it('creates dated and indefinite blocks (RF-015, RF-016)', async () => {
      await expect(service.createBlock('10', { startsOn: '2027-02-01', endsOn: '2027-02-02' })).resolves.toMatchObject({
        roomId: '10',
        startsOn: '2027-02-01',
        endsOn: '2027-02-02',
        releasedAt: null,
      });
      await expect(service.createBlock('10', { startsOn: '2027-03-01' })).resolves.toMatchObject({ endsOn: null });
    });

    it('allows overlapping blocks, each released on its own', async () => {
      const second = await service.createBlock('10', { startsOn: '2027-01-11', endsOn: '2027-01-15' });
      await service.releaseBlock('20');
      await expect(service.getBlock(second.id)).resolves.toMatchObject({ releasedAt: null });
    });

    it.each(['2027-02-01', '2027-01-31'])('rejects the end %s for a block starting on 2027-02-01', (endsOn) =>
      expectRejection(service.createBlock('10', { startsOn: '2027-02-01', endsOn }), 422),
    );

    it('starts a block today or later, but still edits one that already started', async () => {
      await expectRejection(service.createBlock('10', { startsOn: '2027-01-04' }), 422);
      await expectRejection(service.updateBlock('20', { startsOn: '2027-01-04' }), 422);
      await expect(service.createBlock('10', { startsOn: '2027-01-05' })).resolves.toBeDefined();
      store.blocks.set('21', { ...block, id: '21', startsOn: '2027-01-02' });
      await expect(service.updateBlock('21', { endsOn: '2027-01-08' })).resolves.toMatchObject({
        startsOn: '2027-01-02',
        endsOn: '2027-01-08',
      });
    });

    it('validates an edit against the stored dates', () =>
      expectRejection(service.updateBlock('20', { startsOn: '2027-01-12' }), 422));

    it('releases a block keeping its history, and does not edit it afterwards (RF-017)', async () => {
      await service.releaseBlock('20');
      const released = await service.getBlock('20');
      expect(released).toEqual({ ...block, releasedAt: expect.any(String) });
      store.writes = 0;
      await expectRejection(service.updateBlock('20', { endsOn: null }), 409);
    });
  });

  it.each<[string, (inventory: InventoryService) => Promise<unknown>]>([
    ['getRoomType', (inventory) => inventory.getRoomType('9')],
    ['getRoom', (inventory) => inventory.getRoom('9')],
    ['getBlock', (inventory) => inventory.getBlock('9')],
    ['updateRoomType', (inventory) => inventory.updateRoomType('9', {})],
    ['updateRoom', (inventory) => inventory.updateRoom('9', {})],
    ['changeRoomState', (inventory) => inventory.changeRoomState('9', 'administrador', RoomState.Cleaning)],
    ['createBlock', (inventory) => inventory.createBlock('9', { startsOn: '2027-02-01' })],
    ['updateBlock', (inventory) => inventory.updateBlock('9', {})],
    ['releaseBlock', (inventory) => inventory.releaseBlock('9')],
  ])('%s answers 404 for an unknown id', (_name, operation) => expectRejection(operation(service), 404));
});
