export const ROOM_RATES_PORT = Symbol('ROOM_RATES_PORT');

export interface RoomRateData {
  id: string;
  roomTypeId: string;
  night: string;
  amountUsd: string;
}

export interface RoomRateQuery {
  roomTypeId: string;
  /** First night included. */
  from?: string;
  /** First night excluded. */
  to?: string;
  /** Returns only the nights after this one. */
  after?: string;
  limit?: number;
}

/** What setting the rate of several nights did, which is also what is audited. */
export interface RateChanges {
  created: RoomRateData[];
  replaced: RoomRateData[];
}

export interface RoomRatesTransaction {
  /** Locks the type, so that its rates cannot be created nor the type deactivated at the same time. */
  lockRoomType(id: string): Promise<{ active: boolean } | null>;
  list(query: RoomRateQuery): Promise<RoomRateData[]>;
  create(rates: Omit<RoomRateData, 'id'>[]): Promise<RoomRateData[]>;
  updateAmounts(ids: string[], amountUsd: string): Promise<void>;
}

export interface RoomRatesPort {
  find(id: string): Promise<RoomRateData | null>;
  /** Ordered by night. */
  list(query: RoomRateQuery): Promise<RoomRateData[]>;
  updateAmount(id: string, amountUsd: string): Promise<void>;
  transaction<T>(operation: (rates: RoomRatesTransaction) => Promise<T>): Promise<T>;
}
