import { SetMetadata } from '@nestjs/common';
import type { AuditAction, AuditResource, NewAuditEvent } from '../../application/ports/out/audit.port';

export const AUDITED = Symbol('AUDITED');

export type AuditEntry = Pick<NewAuditEvent, 'action' | 'resourceType' | 'resourceId'> & { recordCount?: number };

export interface AuditDefinition<T = unknown> {
  readonly action: AuditAction | ((body: unknown) => AuditAction);
  /** What the `id` of the route identifies or, without it, what the action creates. */
  readonly resource: AuditResource;
  /** Reads of guest data. Any other action is recorded by the transaction that makes the change. */
  readonly query?: boolean;
  /** Whether to record the names of the fields of the body. */
  readonly fields?: boolean;
  /**
   * For actions whose outcome decides what happened. It receives the result of the transaction or, in a query, the
   * response.
   */
  readonly describe?: (result: T, id: string | null) => AuditEntry[];
}

export const Audited = <T>(definition: AuditDefinition<T>) => SetMetadata(AUDITED, definition);

/** A page of records with guest data. */
export const AuditedList = (resource: AuditResource) =>
  Audited<{ items: unknown[] }>({
    action: 'listar_huespedes',
    resource,
    query: true,
    describe: ({ items }) => [
      { action: 'listar_huespedes', resourceType: resource, resourceId: null, recordCount: items.length },
    ],
  });
