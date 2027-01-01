import { AsyncLocalStorage } from 'node:async_hooks';
import type { AuditAction, NewAuditEvent } from '../../application/ports/out/audit.port';
import { isResourceId } from '../../interfaces/http/id.dto';
import type { StaffRequest } from '../auth/auth.decorators';
import type { AuditDefinition } from './audited.decorator';

export type AuditedRequest = StaffRequest & { params?: Record<string, unknown>; body?: unknown };

/** The request in progress, reachable from the transaction that writes its change. */
export interface AuditContext {
  readonly requestId: string;
  readonly request: AuditedRequest;
  readonly definition?: AuditDefinition;
  /** Whether the transaction has recorded the change. */
  recorded: boolean;
}

export const auditContext = new AsyncLocalStorage<AuditContext>();

export function successEvents(definition: AuditDefinition, request: AuditedRequest, result: unknown): NewAuditEvent[] {
  const id = resourceIdOf(request);
  const entries = definition.describe?.(result, id) ?? [
    { action: actionOf(definition, request), resourceType: definition.resource, resourceId: id ?? createdId(result) },
  ];
  return entries.map(({ action, resourceType, resourceId, recordCount }, index) => ({
    action,
    outcome: 'exitoso',
    accountId: request.staff?.id ?? null,
    resourceType,
    resourceId,
    recordCount: recordCount ?? null,
    // Already validated here: every key is a known field. Only the first entry is the modification itself.
    fields: definition.fields === true && index === 0 ? Object.keys(request.body ?? {}) : [],
  }));
}

/** The body may not have been validated, so nothing of it is recorded. */
export function rejectionEvent(definition: AuditDefinition, request: AuditedRequest): NewAuditEvent {
  return {
    action: actionOf(definition, request),
    outcome: 'rechazado',
    accountId: request.staff?.id ?? null,
    resourceType: definition.resource,
    resourceId: resourceIdOf(request),
    recordCount: null,
    fields: [],
  };
}

function actionOf({ action }: AuditDefinition, { body }: AuditedRequest): AuditAction {
  return typeof action === 'function' ? action(body) : action;
}

function resourceIdOf({ params }: AuditedRequest): string | null {
  return isResourceId(params?.id) ? params.id : null;
}

function createdId(result: unknown): string | null {
  const id = (result as { id?: unknown } | null | undefined)?.id;
  return isResourceId(id) ? id : null;
}
