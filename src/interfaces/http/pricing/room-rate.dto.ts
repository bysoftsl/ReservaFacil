import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import type { RoomRateData } from '../../../application/ports/out/room-rates.port';
import { IsCalendarDate } from '../calendar-date.dto';
import { IsResourceId } from '../id.dto';

const IfPresent = () => ValidateIf((_object, value: unknown) => value !== undefined);

export class UpdateRoomRateDto {
  @IsString()
  @Matches(/^\d{1,11}(\.\d{1,2})?$/, {
    message: 'amountUsd debe ser un texto decimal con hasta 11 enteros y 2 decimales.',
  })
  amountUsd!: string;
}

export class CreateRoomRateDto extends UpdateRoomRateDto {
  @IsResourceId()
  roomTypeId!: string;

  @IsCalendarDate()
  night!: string;
}

export class CreateRoomRateRangeDto extends UpdateRoomRateDto {
  @IsResourceId()
  roomTypeId!: string;

  @IsCalendarDate()
  startsOn!: string;

  @IsCalendarDate()
  endsOn!: string;

  /** Authorises changing the nights that already have a rate (RF-045). */
  @IfPresent()
  @IsBoolean()
  reemplazar?: boolean;
}

export class RoomRateListDto {
  @IsResourceId()
  roomTypeId!: string;

  @IfPresent()
  @IsCalendarDate()
  from?: string;

  @IfPresent()
  @IsCalendarDate()
  to?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;

  @IfPresent()
  @IsString()
  @MaxLength(256)
  cursor?: string;
}

// The cursor carries the filters it was created with, so it cannot continue a different query.
const cursorPrefix = ({ roomTypeId, from, to }: RoomRateListDto) => `rates|${roomTypeId}|${from ?? ''}|${to ?? ''}|`;

export function readAfter(query: RoomRateListDto): string | undefined {
  if (query.cursor === undefined) return undefined;
  const cursor = Buffer.from(query.cursor, 'base64url').toString('utf8');
  const prefix = cursorPrefix(query);
  const after = cursor.slice(prefix.length);
  if (!cursor.startsWith(prefix) || !/^\d{4}-\d{2}-\d{2}$/.test(after) || Number.isNaN(Date.parse(after))) {
    throw new BadRequestException('Cursor de tarifas no válido para esta consulta.');
  }
  return after;
}

export function toRatePage(rows: RoomRateData[], query: RoomRateListDto) {
  const items = rows.slice(0, query.limit);
  const nextCursor =
    rows.length > query.limit
      ? Buffer.from(cursorPrefix(query) + items[items.length - 1].night).toString('base64url')
      : null;
  return { items: items.map(toRateResponse), nextCursor };
}

export function toRateResponse(rate: RoomRateData) {
  return { ...rate, currency: 'USD' };
}
