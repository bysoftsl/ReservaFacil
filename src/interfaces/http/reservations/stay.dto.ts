import { BadRequestException } from '@nestjs/common';
import { IsBoolean, IsIn, IsString, Matches, MaxLength } from 'class-validator';
import type { GuestData } from '../../../application/ports/out/reservations.port';
import { RoomState } from '../../../domain/stay-state-machine';
import { IfPresent } from './if-present';
import { GuestContactDto } from './reservation.dto';

export class CheckInDto {
  /** Authorises a check-in before 15:00 (RF-066). */
  @IfPresent()
  @IsBoolean()
  anticipado?: boolean;
}

export class CheckOutDto {
  @IsIn(Object.values(RoomState))
  operationalState!: RoomState;
}

export class UpdateGuestDto extends GuestContactDto {
  @IfPresent()
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  fullName?: string;

  @IfPresent()
  @IsString()
  @Matches(/\S/)
  @MaxLength(50)
  identityDocument?: string;
}

export function toGuestChanges(body: UpdateGuestDto): Partial<GuestData> {
  const { fullName, identityDocument, phone, email, notes } = body;
  const entries = Object.entries({ fullName, identityDocument, phone, email, notes });
  const changes = Object.fromEntries(entries.filter(([, value]) => value !== undefined));
  if (Object.keys(changes).length === 0) throw new BadRequestException('Indica al menos un dato para modificar.');
  return changes;
}
