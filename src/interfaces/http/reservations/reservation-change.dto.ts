import { BadRequestException } from '@nestjs/common';
import { PickType } from '@nestjs/mapped-types';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import type { ChangeRequestState } from '../../../application/ports/out/reservations.port';
import type { ReservationChange } from '../../../application/use-cases/reservation-changes.service';
import { ReservationState } from '../../../domain/stay-state-machine';
import { IsCalendarDate } from '../calendar-date.dto';
import { IsResourceId } from '../id.dto';
import { InventoryPageDto } from '../inventory/inventory-page.dto';
import { IfPresent } from './if-present';

export class AssignRoomDto {
  @IsResourceId()
  roomId!: string;
}

export class UpdateReservationDto {
  @IfPresent()
  @IsCalendarDate()
  arrival?: string;

  @IfPresent()
  @IsCalendarDate()
  departure?: string;

  @IfPresent()
  @IsInt()
  @Min(1)
  @Max(65535)
  guests?: number;

  @IfPresent()
  @IsResourceId()
  roomTypeId?: string;

  @IfPresent()
  @IsResourceId()
  roomId?: string;

  /** Authorises the cancellation of the reservation if there is no room for the change (RF-035). */
  @IfPresent()
  @IsBoolean()
  cancelarSinDisponibilidad?: boolean;
}

export class ApproveChangeDto extends PickType(UpdateReservationDto, ['cancelarSinDisponibilidad']) {}

export class CancelReservationDto {
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  reason?: string | null;
}

export class ReservationListDto extends InventoryPageDto {
  @IfPresent()
  @IsIn(Object.values(ReservationState))
  status?: ReservationState;

  @IfPresent()
  @IsCalendarDate()
  arrivalFrom?: string;

  @IfPresent()
  @IsCalendarDate()
  arrivalTo?: string;

  @IfPresent()
  @IsCalendarDate()
  departureFrom?: string;

  @IfPresent()
  @IsCalendarDate()
  departureTo?: string;
}

export class ReservationSearchDto extends ReservationListDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  text!: string;
}

const changeRequestStates: ChangeRequestState[] = ['pendiente', 'aprobada', 'rechazada', 'anulada'];

export class ChangeRequestListDto extends InventoryPageDto {
  @IfPresent()
  @IsIn(changeRequestStates)
  status?: ChangeRequestState;
}

export function toReservationChange(body: UpdateReservationDto): ReservationChange {
  const { arrival, departure, guests, roomTypeId, roomId } = body;
  if (roomTypeId !== undefined && roomId !== undefined) {
    throw new BadRequestException('Indica roomId o roomTypeId, pero no ambos.');
  }
  const change: ReservationChange = {
    ...(arrival === undefined ? {} : { arrival }),
    ...(departure === undefined ? {} : { departure }),
    ...(guests === undefined ? {} : { guests }),
    ...(roomId === undefined ? {} : { room: { roomId } }),
    ...(roomTypeId === undefined ? {} : { room: { roomTypeId } }),
  };
  if (Object.keys(change).length === 0) throw new BadRequestException('Indica al menos un dato para modificar.');
  return change;
}
