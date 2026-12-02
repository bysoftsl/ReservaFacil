import { PartialType } from '@nestjs/mapped-types';
import { IsDateString, IsOptional, Matches } from 'class-validator';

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
