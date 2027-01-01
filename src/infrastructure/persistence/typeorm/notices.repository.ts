import { Injectable } from '@nestjs/common';
import { DataSource, In, IsNull, LessThan, LessThanOrEqual, MoreThan, Not } from 'typeorm';
import type {
  NoticeData,
  NoticeQuery,
  NoticesPort,
  NoticeSituation,
  NoticeSubject,
} from '../../../application/ports/out/notices.port';
import type { TypeAllocation } from '../../../domain/reservation/allocation';
import type { HotelMoment } from '../../../domain/reservation/hotel-moment';
import { ReservationState } from '../../../domain/stay-state-machine';
import { Notice } from './entities/notice.entity';
import { Reservation } from './entities/reservation.entity';
import { WaitlistRequest } from './entities/waitlist-request.entity';
import { loadAllocation } from './load-allocation';
import { toOption } from './reservations.repository';

@Injectable()
export class TypeOrmNoticesRepository implements NoticesPort {
  constructor(private readonly dataSource: DataSource) {}

  async listNotices({ type, status, after, limit }: NoticeQuery): Promise<NoticeData[]> {
    const rows = await this.dataSource.manager.find(Notice, {
      where: {
        ...(type ? { type } : {}),
        ...(status ? { closedAt: status === 'vigente' ? IsNull() : Not(IsNull()) } : {}),
        ...(after ? { id: MoreThan(after) } : {}),
      },
      relations: { waitlistRequest: true, reservation: true },
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return rows.map(toNotice);
  }

  async expireWaitlistRequests(today: string): Promise<void> {
    await this.dataSource.manager.update(
      WaitlistRequest,
      { status: 'en_espera', arrivalOn: LessThan(today) },
      { status: 'vencida' },
    );
  }

  // A snapshot without locks: this runs every minute and must not hold back the reservations. If something changes
  // meanwhile, the next run corrects the notices, and confirming a request always checks again (RF-040).
  load(now: HotelMoment): Promise<NoticeSituation> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const open = await manager.find(Notice, { where: { closedAt: IsNull() } });
      const reservations = await manager.find(Reservation, {
        where: [
          { status: ReservationState.InStay, departureOn: LessThanOrEqual(now.date) },
          { status: ReservationState.Confirmed, arrivalOn: LessThanOrEqual(now.date) },
        ],
      });
      const requests = await manager.find(WaitlistRequest, {
        where: { status: 'en_espera' },
        relations: { room: true },
        order: { id: 'ASC' },
      });
      // A specific room may have moved to another type since it was requested.
      const waiting = requests.map((row) => ({
        id: row.id,
        ...toOption(row),
        roomTypeId: row.room?.roomTypeId ?? row.roomTypeId,
      }));
      const allocations = new Map<string, TypeAllocation>();
      for (const typeId of new Set(waiting.map(({ roomTypeId }) => roomTypeId))) {
        allocations.set(typeId, await loadAllocation(manager, typeId, now, false));
      }
      return {
        openNotices: open.map((row) => ({ id: row.id, type: row.type, subjectId: subjectOf(row) })),
        reservations: reservations.map((row) => ({
          id: row.id,
          status: row.status,
          arrival: row.arrivalOn,
          departure: row.departureOn,
        })),
        waiting,
        allocations,
      };
    });
  }

  async save(opened: NoticeSubject[], closedIds: string[]): Promise<void> {
    const { manager } = this.dataSource;
    const at = new Date();
    if (closedIds.length > 0) {
      await manager.update(Notice, { id: In(closedIds), closedAt: IsNull() }, { closedAt: at, openKey: null });
    }
    if (opened.length > 0) {
      const rows = opened.map(({ type, subjectId }) => ({
        type,
        createdAt: at,
        openKey: `${type}:${subjectId}`,
        waitlistRequestId: type === 'disponibilidad' ? subjectId : null,
        reservationId: type === 'disponibilidad' ? null : subjectId,
      }));
      // If another instance has just opened the same notice, its row is kept untouched.
      await manager
        .createQueryBuilder()
        .insert()
        .into(Notice)
        .values(rows)
        .orUpdate(['open_key'], ['open_key'])
        .updateEntity(false)
        .execute();
    }
  }
}

function toNotice(row: Notice): NoticeData {
  const subject = row.waitlistRequest ?? row.reservation;
  if (subject === null) throw new Error(`The notice ${row.id} has no request or reservation.`);
  return {
    id: row.id,
    type: row.type,
    status: row.closedAt === null ? 'vigente' : 'cerrado',
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    waitlistRequestId: row.waitlistRequestId,
    reservationId: row.reservationId,
    stay: toOption(subject),
  };
}

function subjectOf({ id, waitlistRequestId, reservationId }: Notice): string {
  const subjectId = waitlistRequestId ?? reservationId;
  if (subjectId === null) throw new Error(`The notice ${id} has no request or reservation.`);
  return subjectId;
}
