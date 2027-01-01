import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { calculateStayPrice } from '../../domain/pricing/stay-price';
import type { StayPrice } from '../../domain/pricing/stay-price';
import { canAllocate } from '../../domain/reservation/allocation';
import type { TypeAllocation } from '../../domain/reservation/allocation';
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
    if (room === null) throw new NotFoundException('Habitación no encontrada.');
    if (!room.active) throw new ConflictException('La habitación está desactivada.');
    capacity = room.capacity;
    resolved = { roomTypeId: room.roomTypeId, roomId: room.id };
  } else {
    const type = await tx.findRoomType(requested.roomTypeId);
    if (type === null) throw new NotFoundException('Tipo de habitación no encontrado.');
    if (!type.active) throw new ConflictException('El tipo de habitación está desactivado.');
    capacity = type.maxCapacity;
    resolved = { roomTypeId: type.id, roomId: null };
  }
  if (guests > capacity) {
    throw new UnprocessableEntityException('La cantidad de huéspedes supera la capacidad de la opción solicitada.');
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
  if (option.departure <= now.date) return true; // No night is left to commit.
  return fitsIn(await tx.allocationOf(option.roomTypeId, now, currentReservationId), option, now);
}

/** Whether the nights left of the stay have a room, in an allocation of its type. */
export function fitsIn(allocation: TypeAllocation, option: StayOption, now: HotelMoment): boolean {
  const arrival = option.arrival < now.date ? now.date : option.arrival;
  return canAllocate({ ...allocation, stays: [...allocation.stays, { ...option, arrival }] });
}

/** RF-046, RF-048 and RF-074: the price with the rates, charges and taxes in force, or a conflict that names the nights. */
export async function priceOf(tx: ReservationsTransaction, option: StayOption): Promise<StayPrice> {
  const { roomTypeId, arrival, departure } = option;
  const rates = await tx.ratesOf(roomTypeId, arrival, departure);
  const price = calculateStayPrice(arrival, departure, rates, await tx.activePricingRules());
  if (!price.ok) throw new RateProblemException(roomTypeId, price.problems);
  const { nights, baseAmountUsd, concepts, totalUsd } = price;
  return { nights, baseAmountUsd, concepts, totalUsd };
}
