import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { calculateBaseAmount } from '../../domain/pricing/base-amount';
import { canAllocate } from '../../domain/reservation/allocation';
import type { HotelMoment } from '../../domain/reservation/hotel-moment';
import type { ReservationsTransaction, StayOption } from '../ports/out/reservations.port';
import { RateProblemException } from '../rate-problem.exception';

/** A specific room, or any room of a type. */
export type RequestedRoom = { roomId: string } | { roomTypeId: string };

/** Checks that the requested room or type exists, is active and has capacity for the guests (RF-024). */
export async function resolveRoom(
  tx: ReservationsTransaction,
  requested: RequestedRoom,
  guests: number,
): Promise<Pick<StayOption, 'roomTypeId' | 'roomId'>> {
  let capacity: number;
  let resolved: Pick<StayOption, 'roomTypeId' | 'roomId'>;
  if ('roomId' in requested) {
    const room = await tx.findRoom(requested.roomId);
    if (room === null) throw new NotFoundException('Habitacion no encontrada.');
    if (!room.active) throw new ConflictException('La habitacion esta desactivada.');
    capacity = room.capacity;
    resolved = { roomTypeId: room.roomTypeId, roomId: room.id };
  } else {
    const type = await tx.findRoomType(requested.roomTypeId);
    if (type === null) throw new NotFoundException('Tipo de habitacion no encontrado.');
    if (!type.active) throw new ConflictException('El tipo de habitacion esta desactivado.');
    capacity = type.maxCapacity;
    resolved = { roomTypeId: type.id, roomId: null };
  }
  if (guests > capacity) {
    throw new UnprocessableEntityException('La cantidad de huespedes supera la capacidad de la opcion solicitada.');
  }
  return resolved;
}

/** RF-026. When changing a reservation, its current nights are not counted against itself. */
export async function isAvailable(
  tx: ReservationsTransaction,
  option: StayOption,
  now: HotelMoment,
  currentReservationId?: string,
): Promise<boolean> {
  const arrival = option.arrival < now.date ? now.date : option.arrival;
  if (option.departure <= arrival) return true; // No night is left to commit.
  const allocation = await tx.allocationOf(option.roomTypeId, now, currentReservationId);
  return canAllocate({ ...allocation, stays: [...allocation.stays, { ...option, arrival }] });
}

/** RF-046 and RF-074: the amount with the rates in force, or a conflict that names the nights. */
export async function priceOf(tx: ReservationsTransaction, option: StayOption): Promise<string> {
  const { roomTypeId, arrival, departure } = option;
  const price = calculateBaseAmount(arrival, departure, await tx.ratesOf(roomTypeId, arrival, departure));
  if (!price.ok) throw new RateProblemException(roomTypeId, price.problems);
  return price.baseAmountUsd;
}
