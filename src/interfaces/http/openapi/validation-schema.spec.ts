import { describe, expect, it } from '@jest/globals';
import { IsPort } from 'class-validator';
import { InventoryPageDto } from '../inventory/inventory-page.dto';
import { UpdateRoomDto } from '../inventory/room.dto';
import { CreateReservationDto } from '../reservations/reservation.dto';
import { schemaOf } from './validation-schema';

describe('schemaOf', () => {
  it('describes formats, limits and nested objects', () => {
    const { properties, required } = schemaOf(CreateReservationDto);
    expect(required).toEqual(expect.arrayContaining(['arrival', 'departure', 'guests', 'guest']));
    expect(required).toHaveLength(4);
    expect(properties.arrival).toMatchObject({ type: 'string', format: 'date' });
    expect(properties.guests).toEqual({ type: 'integer', minimum: 1, maximum: 65535 });
    expect(properties.guest).toMatchObject({
      additionalProperties: false,
      properties: { phone: { type: ['string', 'null'], maxLength: 32 } },
    });
    expect([...(properties.guest.required ?? [])].sort()).toEqual(['fullName', 'identityDocument']);
  });

  it('tells an optional property from one that also accepts null', () => {
    const { properties, required } = schemaOf(UpdateRoomDto);
    expect(required).toBeUndefined();
    expect(properties.number.type).toBe('string');
    expect(properties.description.type).toEqual(['string', 'null']);
    expect(properties).not.toHaveProperty('operationalState');
  });

  it('includes the default values', () => {
    expect(schemaOf(InventoryPageDto)).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
        cursor: { type: 'string', maxLength: 256 },
      },
    });
  });

  it('fails with a decorator that it does not know', () => {
    class UnknownDto {
      @IsPort()
      port!: string;
    }
    expect(() => schemaOf(UnknownDto)).toThrow('isPort');
  });
});
