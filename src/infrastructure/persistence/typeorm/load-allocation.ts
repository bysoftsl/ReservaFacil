import type { EntityManager } from 'typeorm';
import { holdOverdueRooms } from '../../../domain/reservation/allocation';
import type { CommittedStay, TypeAllocation } from '../../../domain/reservation/allocation';
import { isOverdue } from '../../../domain/reservation/hotel-moment';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';
import { ReservationState } from '../../../domain/stay-state-machine';
import { Reservation } from './entities/reservation.entity';
import { RoomBlock } from './entities/room-block.entity';
import { Room } from './entities/room.entity';

/**
 * Active rooms of a type with the blocks and commitments in force from `now` on. Nights already gone are left out:
 * they cannot be assigned any more. The room of a guest who has not left on time is held for tonight. With `locking`,
 * the rows are current reads locked until the transaction ends.
 */
export async function loadAllocation(
  manager: EntityManager,
  roomTypeId: string,
  now: HotelMoment,
  locking: boolean,
  exceptReservationId?: string,
): Promise<TypeAllocation & { rooms: Room[] }> {
  const today = now.date;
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
  const lateStays = manager
    .createQueryBuilder(Reservation, 'reservation')
    .where('reservation.roomTypeId = :roomTypeId AND reservation.departureOn <= :today', { roomTypeId, today })
    .andWhere('reservation.status = :inStay', { inStay: ReservationState.InStay });
  if (locking) for (const query of [rooms, blocks, stays, lateStays]) query.setLock('pessimistic_write');

  const isOther = ({ id }: Reservation) => id !== exceptReservationId;
  const toCommitment = ({ roomId, guestCount, arrivalOn, departureOn }: Reservation): CommittedStay => ({
    roomId,
    guests: guestCount,
    arrival: arrivalOn < today ? today : arrivalOn,
    departure: departureOn,
  });
  const activeRooms = await rooms.getMany();
  const committed = await stays.getMany();
  const overdueRoomIds = (await lateStays.getMany())
    .filter((stay) => isOther(stay) && isOverdue(stay.departureOn, now))
    .flatMap(({ roomId }) => (roomId === null ? [] : [roomId]));
  // Every commitment counts here, even the one being changed: see holdOverdueRooms.
  const held = holdOverdueRooms(
    { rooms: activeRooms, blocks: await blocks.getMany(), stays: committed.map(toCommitment) },
    overdueRoomIds,
    today,
  );
  return { rooms: activeRooms, blocks: held.blocks, stays: committed.filter(isOther).map(toCommitment) };
}
