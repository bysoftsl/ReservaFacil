import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan } from 'typeorm';
import type { Repository } from 'typeorm';
import type { InventoryPageRequest } from '../../../application/ports/out/inventory.port';
import type {
  StaffAccount,
  StaffAccountChanges,
  StaffAccountsPort,
  StaffAccountsTransaction,
} from '../../../application/ports/out/staff-accounts.port';
import type { StaffRole } from '../../../domain/stay-state-machine';
import { withAudit } from './audit-change';
import { StaffUser } from './entities/staff-user.entity';
import { rejectDuplicates } from './reject-duplicates';

@Injectable()
export class TypeOrmStaffAccountsRepository implements StaffAccountsPort {
  constructor(@InjectRepository(StaffUser) private readonly staffUsers: Repository<StaffUser>) {}

  list({ limit, after }: InventoryPageRequest): Promise<StaffAccount[]> {
    return this.staffUsers.find({
      select: accountColumns,
      where: after ? { id: MoreThan(after) } : {},
      order: { id: 'ASC' },
      take: limit + 1,
    });
  }

  find(id: string): Promise<StaffAccount | null> {
    return findAccount(this.staffUsers, id);
  }

  async create(data: { username: string; passwordHash: string; role: StaffRole }): Promise<StaffAccount> {
    return this.staffUsers.manager.transaction((manager) =>
      withAudit(manager, async () => {
        const staffUsers = manager.getRepository(StaffUser);
        const { id, username, role, active } = await rejectDuplicates(
          staffUsers.save(staffUsers.create({ ...data, active: true })),
          DUPLICATE_USERNAME,
        );
        return { id, username, role, active };
      }),
    );
  }

  transaction<T>(operation: (accounts: StaffAccountsTransaction) => Promise<T>): Promise<T> {
    return this.staffUsers.manager.transaction('REPEATABLE READ', (manager) => {
      const staffUsers = manager.getRepository(StaffUser);
      const accounts: StaffAccountsTransaction = {
        async lockActiveAdministrators() {
          const rows = await staffUsers.find({
            select: { id: true },
            where: { role: 'administrador', active: true },
            order: { id: 'ASC' },
            lock: { mode: 'pessimistic_write' },
          });
          return rows.map(({ id }) => id);
        },
        async update(id, changes: StaffAccountChanges) {
          const account = await staffUsers.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
          if (account === null) return null;
          const { role, active, sessionVersion } = account;
          Object.assign(account, Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)));
          // PA-010: a new password, role or state closes the open sessions, which reactivating does not reopen.
          if (changes.passwordHash !== undefined || account.role !== role || account.active !== active) {
            account.sessionVersion = sessionVersion + 1;
          }
          await rejectDuplicates(staffUsers.save(account), DUPLICATE_USERNAME);
          return findAccount(staffUsers, id);
        },
      };
      return withAudit(manager, () => operation(accounts));
    });
  }
}

// Never the password hash.
const accountColumns = { id: true, username: true, role: true, active: true } as const;

function findAccount(staffUsers: Repository<StaffUser>, id: string): Promise<StaffAccount | null> {
  return staffUsers.findOne({ select: accountColumns, where: { id } });
}

const DUPLICATE_USERNAME = 'Ya existe una cuenta con ese nombre de usuario.';
