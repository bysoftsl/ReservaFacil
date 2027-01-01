import { PartialType } from '@nestjs/mapped-types';
import {
  IsBoolean,
  IsIn,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  registerDecorator,
  ValidateIf,
} from 'class-validator';
import type { StaffRole } from '../../../domain/stay-state-machine';

const roles: StaffRole[] = ['administrador', 'recepcionista'];

// bcrypt ignores everything after byte 72, so a longer password would be accepted with any ending.
function FitsInBcrypt(): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'fitsInBcrypt',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown) => typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 72,
        defaultMessage: () => 'password no puede superar 72 bytes.',
      },
    });
}

export class CreateStaffAccountDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  username!: string;

  @IsString()
  @MinLength(12)
  @FitsInBcrypt()
  password!: string;

  @IsIn(roles)
  role!: StaffRole;
}

export class UpdateStaffAccountDto extends PartialType(CreateStaffAccountDto, { skipNullProperties: false }) {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean()
  active?: boolean;
}
