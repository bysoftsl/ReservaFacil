import { describe, expect, it } from '@jest/globals';
import { canAllocate, countAdditionalStays, findAvailableRooms, holdOverdueRooms } from './allocation';
import type { CommittedStay, TypeAllocation } from './allocation';

const date = (day: number) => `2027-05-${String(day).padStart(2, '0')}`;
const stay = (from: number, to: number, roomId: string | null = null, guests = 2): CommittedStay => ({
  arrival: date(from),
  departure: date(to),
  roomId,
  guests,
});
const block = (roomId: string, from: number, to: number | null) => ({
  roomId,
  startsOn: date(from),
  endsOn: to === null ? null : date(to),
});
const room = (id: string, capacity = 2) => ({ id, capacity });
const given = (partial: Partial<TypeAllocation>): TypeAllocation => ({ rooms: [], blocks: [], stays: [], ...partial });

describe('canAllocate', () => {
  it('accepts consecutive stays in the same room and rejects a shared night (CA-025)', () => {
    const rooms = [room('A')];
    for (const assigned of ['A', null]) {
      expect(canAllocate(given({ rooms, stays: [stay(8, 10, assigned), stay(10, 12, assigned)] }))).toBe(true);
      expect(canAllocate(given({ rooms, stays: [stay(8, 11, assigned), stay(10, 12, assigned)] }))).toBe(false);
    }
  });

  it('counts a stay without assigned room as a commitment (CA-026)', () => {
    expect(canAllocate(given({ rooms: [room('A')], stays: [stay(10, 12), stay(11, 13, 'A')] }))).toBe(false);
    expect(canAllocate(given({ rooms: [room('A'), room('B')], stays: [stay(10, 12), stay(11, 13, 'A')] }))).toBe(true);
  });

  it('needs the same room for the whole stay, not a free room every night (CA-067)', () => {
    const allocation = given({ rooms: [room('A'), room('B')], blocks: [block('A', 10, 11), block('B', 11, 12)] });
    expect(canAllocate({ ...allocation, stays: [stay(10, 12)] })).toBe(false);
    expect(canAllocate({ ...allocation, stays: [stay(10, 11), stay(11, 12)] })).toBe(true);
  });

  it('respects dated and indefinite blocks, also for assigned rooms (CA-066)', () => {
    const rooms = [room('A')];
    for (const assigned of ['A', null]) {
      const stays = [stay(10, 12, assigned)];
      expect(canAllocate(given({ rooms, stays, blocks: [block('A', 11, 20)] }))).toBe(false);
      expect(canAllocate(given({ rooms, stays, blocks: [block('A', 1, null)] }))).toBe(false);
      expect(canAllocate(given({ rooms, stays, blocks: [block('A', 5, 10), block('A', 12, null)] }))).toBe(true);
    }
  });

  it('rejects an assigned room that is missing or too small', () => {
    expect(canAllocate(given({ rooms: [room('A')], stays: [stay(10, 12, 'B')] }))).toBe(false);
    expect(canAllocate(given({ rooms: [room('A', 1)], stays: [stay(10, 12, 'A')] }))).toBe(false);
  });

  it('keeps the large room for the stay that needs it', () => {
    const rooms = [room('big', 4), room('small', 2)];
    expect(canAllocate(given({ rooms, stays: [stay(10, 12), stay(10, 12, null, 4)] }))).toBe(true);
    expect(canAllocate(given({ rooms, stays: [stay(10, 12, 'big'), stay(10, 12, null, 4)] }))).toBe(false);
  });

  it('agrees with trying every assignment in random small cases', () => {
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    const bruteForce = ({ rooms, blocks, stays }: TypeAllocation): boolean => {
      const overlap = (a: CommittedStay, from: string, to: string | null) =>
        from < a.departure && (to === null || to > a.arrival);
      const attempt = (index: number, placed: CommittedStay[]): boolean => {
        if (index === stays.length) return true;
        const next = stays[index];
        return rooms.some(
          ({ id, capacity }) =>
            (next.roomId === null || next.roomId === id) &&
            capacity >= next.guests &&
            !blocks.some((item) => item.roomId === id && overlap(next, item.startsOn, item.endsOn)) &&
            !placed.some((item) => item.roomId === id && overlap(next, item.arrival, item.departure)) &&
            attempt(index + 1, [...placed, { ...next, roomId: id }]),
        );
      };
      return attempt(0, []);
    };
    const outcomes = { true: 0, false: 0 };
    for (let round = 0; round < 3000; round += 1) {
      const ids = ['A', 'B', 'C', 'D'].slice(0, 2 + random(3));
      const allocation: TypeAllocation = {
        rooms: ids.map((id) => room(id, 1 + random(3))),
        blocks: Array.from({ length: random(4) }, () => {
          const from = 1 + random(10);
          return block(ids[random(ids.length)], from, random(5) === 0 ? null : from + 1 + random(4));
        }),
        stays: Array.from({ length: 1 + random(7) }, () => {
          const from = 1 + random(10);
          return stay(from, from + 1 + random(5), random(4) === 0 ? ids[random(ids.length)] : null, 1 + random(2));
        }),
      };
      const expected = bruteForce(allocation);
      outcomes[`${expected}`] += 1;
      if (canAllocate(allocation) !== expected) throw new Error(`Expected ${expected}: ${JSON.stringify(allocation)}`);
    }
    expect(Math.min(outcomes.true, outcomes.false)).toBeGreaterThan(300);
  });
});

describe('availability for a new stay', () => {
  const rooms = [room('A'), room('B'), room('C', 1)];
  const requested = { arrival: date(10), departure: date(12), guests: 2 };

  it('offers the compatible free rooms but accepts fewer stays when some are committed', () => {
    const allocation = given({ rooms, stays: [stay(9, 11)] });
    expect(findAvailableRooms(allocation, requested)).toEqual(['A', 'B']);
    expect(countAdditionalStays(allocation, requested)).toBe(1);
  });

  it('offers nothing when the commitments take every compatible room', () => {
    const allocation = given({ rooms, stays: [stay(9, 12), stay(11, 13, 'A')] });
    expect(findAvailableRooms(allocation, requested)).toEqual([]);
    expect(countAdditionalStays(allocation, requested)).toBe(0);
  });

  it('accepts as many stays as compatible rooms in an empty hotel', () => {
    expect(countAdditionalStays(given({ rooms }), requested)).toBe(2);
    expect(countAdditionalStays(given({ rooms }), { ...requested, guests: 1 })).toBe(3);
  });
});

describe('rooms of guests who have not left', () => {
  const rooms = [
    { id: 'A', capacity: 2 },
    { id: 'B', capacity: 2 },
  ];
  const tonight = { guests: 2, arrival: '2027-01-31', departure: '2027-02-01' };
  const hold = (stays: CommittedStay[], overdue: string[]) =>
    holdOverdueRooms({ rooms, blocks: [], stays }, overdue, '2027-01-31');

  it('are held for tonight only', () => {
    const held = hold([], ['A']);
    expect(findAvailableRooms(held, tonight)).toEqual(['B']);
    expect(findAvailableRooms(held, { ...tonight, arrival: '2027-02-01', departure: '2027-02-02' })).toEqual([
      'A',
      'B',
    ]);
  });

  it('are not held when a commitment of tonight needs them, and the others still are', () => {
    const held = hold([{ ...tonight, roomId: 'A' }], ['A', 'B']);
    expect(canAllocate(held)).toBe(true);
    expect(held.blocks).toEqual([{ roomId: 'B', startsOn: '2027-01-31', endsOn: '2027-02-01' }]);
  });

  it('are not held beyond what the unassigned commitments allow', () => {
    expect(hold([{ ...tonight, roomId: null }], ['A', 'B']).blocks).toHaveLength(1);
  });
});
