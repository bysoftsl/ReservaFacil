import type { EntityManager } from 'typeorm';
import type { TypeAllocation } from '../../../domain/reservation/allocation';
import { ReservationState } from '../../../domain/stay-state-machine';
import { Reservation } from './entities/reservation.entity';
import { RoomBlock } from './entities/room-block.entity';
import { Room } from './entities/room.entity';

/**
 * Active rooms of a type with the blocks and commitments in force from `today` on. Nights already gone are left out:
 * they cannot be assigned any more. With `locking`, the rows are current reads locked until the transaction ends.
 */
export async function loadAllocation(
  manager: EntityManager,
  roomTypeId: string,
  today: string,
  locking: boolean,
  exceptReservationId?: string,
): Promise<TypeAllocation & { rooms: Room[] }> {
  const rooms = manager
    .createQueryBuilder(Room, 'room')
    .where('room.roomTypeId = :roomTypeId AND room.active = TRUE', { roomTypeId })
    .orderBy('room.id', 'ASC');
  const blocks = manager
    .createQueryBuilder(RoomBlock, 'block')
    .where('block.releasedAt IS NULL AND (block.endsOn IS NULL OR block.endsOn > :today)', { today })
    .andWhere('block.roomId IN (SELECT id FROM room WHERE room_type_id = :roomTypeId)', { roomTypeId });
  const stays = manager
    .createQueryBuilder(Reservation, 'reservation')
    .where('reservation.roomTypeId = :roomTypeId AND reservation.departureOn > :today', { roomTypeId, today })
    .andWhere('reservation.status IN (:...committed)', {
      committed: [ReservationState.Confirmed, ReservationState.InStay],
    });
  if (exceptReservationId !== undefined) {
    stays.andWhere('reservation.id <> :exceptReservationId', { exceptReservationId });
  }
  if (locking) for (const query of [rooms, blocks, stays]) query.setLock('pessimistic_write');

  return {
    rooms: await rooms.getMany(),
    blocks: await blocks.getMany(),
    stays: (await stays.getMany()).map(({ roomId, guestCount, arrivalOn, departureOn }) => ({
      roomId,
      guests: guestCount,
      arrival: arrivalOn < today ? today : arrivalOn,
      departure: departureOn,
    })),
  };
}
