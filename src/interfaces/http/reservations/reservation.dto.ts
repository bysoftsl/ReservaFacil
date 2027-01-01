import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { ReservationData } from '../../../application/ports/out/reservations.port';
import type { ReservationRequest } from '../../../application/use-cases/reservations.service';
import type { Balance } from '../../../domain/payments/balance';
import { IsCalendarDate } from '../calendar-date.dto';
import { IsResourceId } from '../id.dto';
import { IfPresent } from './if-present';

export class GuestContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class GuestDto extends GuestContactDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  fullName!: string;

  // Free format: guests may identify themselves with a foreign passport.
  @IsString()
  @Matches(/\S/)
  @MaxLength(50)
  identityDocument!: string;
}

export class CreateReservationDto {
  @IsCalendarDate()
  arrival!: string;

  @IsCalendarDate()
  departure!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  guests!: number;

  @IfPresent()
  @IsResourceId()
  roomTypeId?: string;

  @IfPresent()
  @IsResourceId()
  roomId?: string;

  @IsObject()
  @ValidateNested()
  @Type(() => GuestDto)
  guest!: GuestDto;
}

export function toReservationRequest(body: CreateReservationDto): ReservationRequest {
  const { arrival, departure, guests, roomTypeId, roomId, guest } = body;
  if ((roomTypeId === undefined) === (roomId === undefined)) {
    throw new BadRequestException('Indica roomId o roomTypeId, pero no ambos.');
  }
  return {
    option: roomId !== undefined ? { roomId } : { roomTypeId: roomTypeId as string },
    arrival,
    departure,
    guests,
    guest: {
      fullName: guest.fullName,
      identityDocument: guest.identityDocument,
      phone: guest.phone ?? null,
      email: guest.email ?? null,
      notes: guest.notes ?? null,
    },
  };
}

export function toReservationResponse(reservation: ReservationData) {
  return { ...reservation, currency: 'USD' };
}

export function toBalanceResponse(balance: Balance) {
  return { ...balance, currency: 'USD' };
}
