import type { EntityManager } from 'typeorm';
import type { NewAuditEvent } from '../../../application/ports/out/audit.port';
import { auditContext, successEvents } from '../../audit/audit-context';
import { AuditEvent } from './entities/audit-event.entity';

/**
 * Runs a change and records it in the same transaction: if the event cannot be saved, neither is the change. Without a
 * request in progress (jobs and scripts) there is nothing to record.
 */
export async function withAudit<T>(manager: EntityManager, change: () => Promise<T>): Promise<T> {
  const result = await change();
  const current = auditContext.getStore();
  if (current?.definition !== undefined && current.definition.query !== true) {
    await insertEvents(manager, successEvents(current.definition, current.request, result));
    current.recorded = true;
  }
  return result;
}

export async function insertEvents(manager: EntityManager, events: NewAuditEvent[]): Promise<void> {
  const occurredAt = new Date();
  const requestId = auditContext.getStore()?.requestId ?? null;
  await manager.insert(
    AuditEvent,
    events.map(({ fields, ...event }) => ({
      ...event,
      occurredAt,
      requestId,
      fields: fields.length === 0 ? null : fields.join(','),
    })),
  );
}
