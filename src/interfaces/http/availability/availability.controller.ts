import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, Max, Min, ValidateIf } from 'class-validator';
import { AvailabilityService } from '../../../application/use-cases/availability.service';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IsCalendarDate } from '../calendar-date.dto';
import { IsResourceId } from '../id.dto';
import { Contract } from '../openapi/contract.decorator';

export class AvailabilityQueryDto {
  @IsCalendarDate()
  arrival!: string;

  @IsCalendarDate()
  departure!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  guests!: number;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsResourceId()
  roomTypeId?: string;
}

@Controller('disponibilidad')
@Roles('administrador', 'recepcionista')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get()
  @Contract('Consulta la disponibilidad y su importe', { 200: 'Disponibilidad' }, { errors: [404, 422] })
  async find(@Query() query: AvailabilityQueryDto) {
    const { arrival, departure, guests } = query;
    const types = await this.availability.find(query);
    return {
      arrival,
      departure,
      guests,
      items: types.map(({ type, additionalReservations, rooms, price }) => ({
        roomTypeId: type.id,
        name: type.name,
        additionalReservations,
        rooms: rooms.map(({ id, number, capacity, location, description }) => ({
          id,
          number,
          capacity,
          location,
          description,
        })),
        baseAmountUsd: price.ok ? price.baseAmountUsd : null,
        concepts: price.ok ? price.concepts : [],
        totalUsd: price.ok ? price.totalUsd : null,
        currency: 'USD',
        rateProblems: price.ok ? [] : price.problems,
      })),
    };
  }
}
