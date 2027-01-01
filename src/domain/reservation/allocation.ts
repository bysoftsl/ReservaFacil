/** Calendar dates are YYYY-MM-DD strings and every interval is [start, end). */
export interface AllocatableRoom {
  readonly id: string;
  readonly capacity: number;
}

export interface RoomUnavailability {
  readonly roomId: string;
  readonly startsOn: string;
  /** `null` when the room is blocked indefinitely. */
  readonly endsOn: string | null;
}

export interface CommittedStay {
  /** `null` while the reservation has no assigned room. */
  readonly roomId: string | null;
  readonly guests: number;
  readonly arrival: string;
  readonly departure: string;
}

/** Inventory and commitments of a single room type: a reservation only uses rooms of its own type. */
export interface TypeAllocation {
  /** Active rooms only. */
  readonly rooms: readonly AllocatableRoom[];
  readonly blocks: readonly RoomUnavailability[];
  readonly stays: readonly CommittedStay[];
}

// Measured calendars need far fewer. Beyond it the operation fails with an error, never as a lack of rooms, so that a
// pathological search cannot hold the inventory lock.
const MAX_SEARCH_STATES = 5_000;

function overlaps(startsOn: string, endsOn: string | null, arrival: string, departure: string): boolean {
  return startsOn < departure && (endsOn === null || endsOn > arrival);
}

/**
 * Whether every stay can have one compatible room for its whole duration (RF-026), keeping the assigned rooms. The
 * answer is exact: counting free rooms per night is not enough, because a guest does not change rooms.
 */
export function canAllocate({ rooms, blocks, stays }: TypeAllocation): boolean {
  const capacities = new Map(rooms.map((room) => [room.id, room.capacity]));
  const occupied = new Map<string, RoomUnavailability[]>(rooms.map((room) => [room.id, []]));
  for (const block of blocks) occupied.get(block.roomId)?.push(block);

  const isFree = (roomId: string, { guests, arrival, departure }: CommittedStay): boolean =>
    (capacities.get(roomId) ?? 0) >= guests &&
    !occupied.get(roomId)?.some(({ startsOn, endsOn }) => overlaps(startsOn, endsOn, arrival, departure));

  for (const stay of stays) {
    if (stay.roomId === null) continue;
    if (!isFree(stay.roomId, stay)) return false;
    occupied.get(stay.roomId)?.push({ roomId: stay.roomId, startsOn: stay.arrival, endsOn: stay.departure });
  }

  const pending = stays
    .filter((stay) => stay.roomId === null)
    .sort((a, b) => (a.arrival < b.arrival ? -1 : a.arrival > b.arrival ? 1 : 0));
  return splitByGaps(pending).every((group) =>
    canPlace(
      group,
      rooms.map((room) => group.map((stay) => isFree(room.id, stay))),
    ),
  );
}

/**
 * Holds tonight the rooms whose guests have not left on time, so that they are not offered. A room already promised to
 * someone else for tonight is not held: that commitment stands, and no other operation must fail because of it.
 */
export function holdOverdueRooms(
  allocation: TypeAllocation,
  overdueRoomIds: readonly string[],
  today: string,
): TypeAllocation {
  return overdueRoomIds.reduce((held, roomId) => {
    const next = { ...held, blocks: [...held.blocks, { roomId, startsOn: today, endsOn: nextDate(today) }] };
    return canAllocate(next) ? next : held;
  }, allocation);
}

/** Rooms that can take one more stay without leaving any commitment without a room. */
export function findAvailableRooms(allocation: TypeAllocation, stay: Omit<CommittedStay, 'roomId'>): string[] {
  return allocation.rooms
    .map((room) => room.id)
    .filter((roomId) => canAllocate({ ...allocation, stays: [...allocation.stays, { ...stay, roomId }] }));
}

/** How many more unassigned stays like this one can be accepted at the same time. */
export function countAdditionalStays(allocation: TypeAllocation, stay: Omit<CommittedStay, 'roomId'>): number {
  const stays = [...allocation.stays];
  for (let accepted = 0; accepted < allocation.rooms.length; accepted += 1) {
    stays.push({ ...stay, roomId: null });
    if (!canAllocate({ ...allocation, stays })) return accepted;
  }
  return allocation.rooms.length;
}

/** Groups of stays (sorted by arrival) that share no night with each other are independent problems. */
function splitByGaps(stays: readonly CommittedStay[]): CommittedStay[][] {
  const groups: CommittedStay[][] = [];
  let latestDeparture = '';
  for (const stay of stays) {
    if (stay.arrival >= latestDeparture) groups.push([]);
    groups[groups.length - 1].push(stay);
    if (stay.departure > latestDeparture) latestDeparture = stay.departure;
  }
  return groups;
}

/** `candidates[room][stay]` tells whether the room can host the stay, leaving aside the other stays of the group. */
function canPlace(stays: readonly CommittedStay[], candidates: readonly boolean[][]): boolean {
  const rooms = candidates.map((_row, room) => room);
  const arrivals = [...new Set(stays.map((stay) => stay.arrival))];
  if (!hasRoomsEachNight(stays, arrivals, rooms.length, (room, stay) => candidates[room][stay])) return false;

  // Interchangeable rooms host the same stays; trying one of them is enough.
  const kinds = candidates.map((row) => row.map(Number).join(''));
  // How many of the stays from each index on a room could host: the least flexible rooms are filled first.
  const flexibility = candidates.map((row) => {
    const counts = new Array<number>(row.length + 1).fill(0);
    for (let stay = row.length - 1; stay >= 0; stay -= 1) counts[stay] = counts[stay + 1] + Number(row[stay]);
    return counts;
  });
  const deadEnds = new Set<string>();
  let states = 0;

  // Stays are placed by arrival, so a room is free as soon as its last stay has departed.
  const place = (index: number, busyUntil: readonly string[]): boolean => {
    if (index === stays.length) return true;
    const { arrival, departure } = stays[index];
    const current = busyUntil.map((date) => (date > arrival ? date : ''));
    const roomKeys = current.map((date, room) => `${kinds[room]}@${date}`);
    const state = `${index}|${[...roomKeys].sort().join()}`;
    if (deadEnds.has(state)) return false;
    states += 1;
    if (states > MAX_SEARCH_STATES) throw new Error('The room allocation search exceeded its limit.');

    // Look ahead while rooms are still busy, to leave a dead end as soon as some later night cannot be covered.
    const lastBusy = current.reduce((latest, date) => (date > latest ? date : latest), '');
    const upcoming = arrivals.filter((night) => night >= arrival && night < lastBusy);
    const canHost = (room: number, stay: number) =>
      stay >= index && candidates[room][stay] && current[room] <= stays[stay].arrival;
    if (!hasRoomsEachNight(stays, upcoming, rooms.length, canHost, index)) {
      deadEnds.add(state);
      return false;
    }

    const tried = new Set<string>();
    const byFlexibility = [...rooms].sort((a, b) => flexibility[a][index] - flexibility[b][index]);
    for (const room of byFlexibility) {
      if (!candidates[room][index] || current[room] !== '' || tried.has(roomKeys[room])) continue;
      tried.add(roomKeys[room]);
      const next = [...current];
      next[room] = departure;
      if (place(index + 1, next)) return true;
    }
    deadEnds.add(state);
    return false;
  };
  return place(
    0,
    candidates.map(() => ''),
  );
}

/** Quick necessary condition: the stays sharing each of the nights must fit in different rooms (bipartite matching). */
function hasRoomsEachNight(
  stays: readonly CommittedStay[],
  nights: readonly string[],
  roomCount: number,
  canHost: (room: number, stay: number) => boolean,
  firstStay = 0,
): boolean {
  return nights.every((night) => {
    const hosted = new Map<number, number>();
    const assign = (stay: number, visited: Set<number>): boolean => {
      for (let room = 0; room < roomCount; room += 1) {
        if (visited.has(room) || !canHost(room, stay)) continue;
        visited.add(room);
        const other = hosted.get(room);
        if (other === undefined || assign(other, visited)) {
          hosted.set(room, stay);
          return true;
        }
      }
      return false;
    };
    // Stays are sorted by arrival, so none after the first later arrival covers this night.
    for (let stay = firstStay; stay < stays.length && stays[stay].arrival <= night; stay += 1) {
      if (stays[stay].departure > night && !assign(stay, new Set<number>())) return false;
    }
    return true;
  });
}

function nextDate(date: string): string {
  return new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
}
