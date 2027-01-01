import { PartialType } from '@nestjs/mapped-types';
import { IsDateString, IsIn, IsOptional, Matches } from 'class-validator';
import type { RoomBlockStatus } from '../../../application/ports/out/inventory.port';
import { IsResourceId } from '../id.dto';
import { IfPresent } from '../reservations/if-present';
import { InventoryPageDto } from './inventory-page.dto';

export class CreateRoomBlockDto {
  @IsDateString({ strict: true })
  @Matches(/^[1-9]\d{3}-\d{2}-\d{2}$/)
  startsOn!: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^[1-9]\d{3}-\d{2}-\d{2}$/)
  endsOn?: string | null;
}

export class UpdateRoomBlockDto extends PartialType(CreateRoomBlockDto, { skipNullProperties: false }) {}

const blockStatuses: RoomBlockStatus[] = ['vigente', 'cerrado'];

export class RoomBlockListDto extends InventoryPageDto {
  @IfPresent()
  @IsResourceId()
  roomId?: string;

  @IfPresent()
  @IsIn(blockStatuses)
  status?: RoomBlockStatus;
}
