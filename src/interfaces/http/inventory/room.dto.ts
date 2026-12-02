import { OmitType, PartialType } from '@nestjs/mapped-types';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { RoomState } from '../../../domain/stay-state-machine';
import { IsResourceId } from '../id.dto';

export class CreateRoomDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(32)
  number!: string;

  @IsResourceId()
  roomTypeId!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  capacity!: number;

  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  location!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsEnum(RoomState)
  operationalState!: RoomState;
}

export class UpdateRoomDto extends PartialType(OmitType(CreateRoomDto, ['operationalState'] as const), {
  skipNullProperties: false,
}) {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  active?: boolean;
}

export class UpdateRoomStateDto {
  @IsEnum(RoomState)
  operationalState!: RoomState;
}
