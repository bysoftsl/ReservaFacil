import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuditEventData, AuditPort, AuditQuery, NewAuditEvent } from '../../../application/ports/out/audit.port';
import { hotelDayStart } from '../../adapters/time/hotel-calendar.adapter';
import { insertEvents } from './audit-change';
import { AuditEvent } from './entities/audit-event.entity';

@Injectable()
export class TypeOrmAuditRepository implements AuditPort {
  constructor(private readonly dataSource: DataSource) {}

  record(events: NewAuditEvent[]): Promise<void> {
    return insertEvents(this.dataSource.manager, events);
  }

  async list({ from, to, after, limit, ...filters }: AuditQuery): Promise<AuditEventData[]> {
    const events = this.dataSource.manager
      .createQueryBuilder(AuditEvent, 'event')
      .orderBy('event.id', 'DESC')
      .take(limit + 1);
    if (from !== undefined) events.andWhere('event.occurredAt >= :from', { from: hotelDayStart(from) });
    if (to !== undefined) events.andWhere('event.occurredAt < :to', { to: hotelDayStart(to) });
    if (after !== undefined) events.andWhere('event.id < :after', { after });
    for (const field of ['action', 'outcome', 'accountId', 'resourceType', 'resourceId'] as const) {
      if (filters[field] !== undefined) events.andWhere(`event.${field} = :${field}`, { [field]: filters[field] });
    }
    return (await events.getMany()).map(({ occurredAt, fields, ...event }) => ({
      ...event,
      occurredAt: occurredAt.toISOString(),
      fields: fields === null ? [] : fields.split(','),
    }));
  }
}
