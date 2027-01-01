import { beforeEach, describe, expect, it } from '@jest/globals';
import type { CommittedStay } from '../../domain/reservation/allocation';
import { ReservationState } from '../../domain/stay-state-machine';
import type { NoticesPort, NoticeSituation, NoticeSubject } from '../ports/out/notices.port';
import { NoticesService } from './notices.service';

const option = { roomTypeId: '1', roomId: null, arrival: '2027-05-10', departure: '2027-05-12', guests: 2 };
const taken: CommittedStay = { ...option, roomId: '10' };

describe('NoticesService', () => {
  let situation: NoticeSituation;
  let saved: { opened: NoticeSubject[]; closedIds: string[] };
  let expiredBefore: string | undefined;
  let now: { date: string; time: string };
  let service: NoticesService;

  beforeEach(() => {
    now = { date: '2027-05-10', time: '10:00' };
    situation = { openNotices: [], reservations: [], waiting: [], allocations: new Map() };
    const port: NoticesPort = {
      listNotices: async () => [],
      expireWaitlistRequests: async (today) => {
        expiredBefore = today;
      },
      load: async () => situation,
      save: async (opened, closedIds) => {
        saved = { opened, closedIds };
      },
    };
    service = new NoticesService(port, { now: () => now });
  });

  const withRoom = (stays: CommittedStay[]) =>
    situation.allocations.set('1', { rooms: [{ id: '10', capacity: 2 }], blocks: [], stays });
  const refreshed = async () => {
    await service.refresh();
    return saved;
  };

  it('opens an availability notice for every request that fits, and closes it when it no longer does (CA-037)', async () => {
    situation.waiting = [
      { ...option, id: '1' },
      { ...option, id: '2', roomId: '10' },
      { ...option, id: '3', guests: 3 },
    ];
    withRoom([taken]);
    await expect(refreshed()).resolves.toEqual({ opened: [], closedIds: [] });
    withRoom([]);
    await expect(refreshed()).resolves.toEqual({
      opened: [
        { type: 'disponibilidad', subjectId: '1' },
        { type: 'disponibilidad', subjectId: '2' },
      ],
      closedIds: [],
    });
    situation.openNotices = [{ id: '7', type: 'disponibilidad', subjectId: '1' }];
    await expect(refreshed()).resolves.toEqual({
      opened: [{ type: 'disponibilidad', subjectId: '2' }],
      closedIds: [],
    });
    withRoom([taken]);
    await expect(refreshed()).resolves.toEqual({ opened: [], closedIds: ['7'] });
    expect(expiredBefore).toBe('2027-05-10');
  });

  it.each([
    ['salida_tardia', ReservationState.InStay, '2027-05-08', '2027-05-10', '12:29', '12:30'],
    ['posible_ausencia', ReservationState.Confirmed, '2027-05-10', '2027-05-12', '21:59', '22:00'],
  ] as const)(
    'opens "%s" at its minute, once (CA-079, CA-082)',
    async (type, status, arrival, departure, before, at) => {
      situation.reservations = [{ id: '5', status, arrival, departure }];
      now.time = before;
      await expect(refreshed()).resolves.toEqual({ opened: [], closedIds: [] });
      now.time = at;
      await expect(refreshed()).resolves.toEqual({ opened: [{ type, subjectId: '5' }], closedIds: [] });
      situation.openNotices = [{ id: '8', type, subjectId: '5' }];
      await expect(refreshed()).resolves.toEqual({ opened: [], closedIds: [] });
      situation.reservations = [];
      await expect(refreshed()).resolves.toEqual({ opened: [], closedIds: ['8'] });
    },
  );

  it('keeps a notice whose request could not be evaluated, updates the others and reports the error', async () => {
    const broken = new Error('limit');
    situation.allocations.set('2', {
      get rooms(): never {
        throw broken;
      },
      blocks: [],
      stays: [],
    });
    withRoom([]);
    situation.waiting = [
      { ...option, id: '1', roomTypeId: '2' },
      { ...option, id: '2' },
    ];
    situation.openNotices = [{ id: '7', type: 'disponibilidad', subjectId: '1' }];
    await expect(service.refresh()).rejects.toMatchObject({ errors: [broken] });
    expect(saved).toEqual({ opened: [{ type: 'disponibilidad', subjectId: '2' }], closedIds: [] });
  });
});
