import type { StaffRole } from '../../../domain/stay-state-machine';
import type { InventoryPageRequest } from './inventory.port';

export const STAFF_ACCOUNTS_PORT = Symbol('STAFF_ACCOUNTS_PORT');

/** Account data that may leave the application: the password hash is never part of it. */
export interface StaffAccount {
  readonly id: string;
  readonly username: string;
  readonly role: StaffRole;
  readonly active: boolean;
}

export interface StaffAccountChanges {
  readonly username?: string;
  readonly passwordHash?: string;
  readonly role?: StaffRole;
  readonly active?: boolean;
}

export interface StaffAccountsTransaction {
  /** Ids of the active administrators, locked until the transaction ends so that concurrent removals wait. */
  lockActiveAdministrators(): Promise<string[]>;
  /** Writes only the given fields; resolves `null` when the account does not exist. */
  update(id: string, changes: StaffAccountChanges): Promise<StaffAccount | null>;
}

export interface StaffAccountsPort {
  /** In order of creation, with one more than `limit` when there is another page. */
  list(page: InventoryPageRequest): Promise<StaffAccount[]>;
  find(id: string): Promise<StaffAccount | null>;
  /** Rejects with a conflict when the username is taken. */
  create(data: { username: string; passwordHash: string; role: StaffRole }): Promise<StaffAccount>;
  /** Runs the operation atomically and rolls back on failure. */
  transaction<T>(operation: (accounts: StaffAccountsTransaction) => Promise<T>): Promise<T>;
}
