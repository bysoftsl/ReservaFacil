import { registerDecorator } from 'class-validator';

export function isResourceId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n;
}

export function IsResourceId(): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'isResourceId',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: isResourceId,
        defaultMessage: () => 'El identificador debe ser un BIGINT UNSIGNED positivo representado como texto.',
      },
    });
}

export class IdParamsDto {
  @IsResourceId()
  id!: string;
}
