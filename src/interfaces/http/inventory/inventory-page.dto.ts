import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import type { InventoryPageRequest } from '../../../application/ports/out/inventory.port';
import { isResourceId } from '../id.dto';

export class InventoryPageDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(256)
  cursor?: string;
}

// Names the collection and, if it has any, its filters: a cursor only continues the query that created it.
type Collection = string;

export function readPage(query: InventoryPageDto, collection: Collection): InventoryPageRequest {
  if (query.cursor === undefined) return { limit: query.limit };
  let cursor: unknown;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(query.cursor)) throw new SyntaxError('Invalid base64url.');
    cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'));
  } catch (error: unknown) {
    if (error instanceof SyntaxError) throw new BadRequestException('Cursor de inventario no válido.');
    throw error;
  }
  if (
    typeof cursor !== 'object' ||
    cursor === null ||
    !('collection' in cursor) ||
    cursor.collection !== collection ||
    !('after' in cursor) ||
    !isResourceId(cursor.after)
  ) {
    throw new BadRequestException('Cursor de inventario no válido para esta consulta.');
  }
  return { limit: query.limit, after: cursor.after };
}

export function toPage<T extends { id: string }>(rows: T[], limit: number, collection: Collection) {
  const items = rows.slice(0, limit);
  const nextCursor =
    rows.length > limit
      ? Buffer.from(JSON.stringify({ collection, after: items[items.length - 1].id })).toString('base64url')
      : null;
  return { items, nextCursor };
}
