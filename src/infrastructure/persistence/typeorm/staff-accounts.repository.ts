import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import type { Repository } from 'typeorm';
import type {
  StaffAccount,
  StaffAccountChanges,
  StaffAccountsPort,
  StaffAccountsTransaction,
} from '../../../application/ports/out/staff-accounts.port';
import type { StaffRole } from '../../../domain/stay-state-machine';
import { StaffUser } from './entities/staff-user.entity';

@Injectable()
export class TypeOrmStaffAccountsRepository implements StaffAccountsPort {
  constructor(@InjectRepository(StaffUser) private readonly staffUsers: Repository<StaffUser>) {}

  find(id: string): Promise<StaffAccount | null> {
    return findAccount(this.staffUsers, id);
  }

  async create(data: { username: string; passwordHash: string; role: StaffRole }): Promise<StaffAccount> {
    const { id, username, role, active } = await rejectDuplicates(
      this.staffUsers.save(this.staffUsers.create({ ...data, active: true })),
    );
    return { id, username, role, active };
  }

  transaction<T>(operation: (accounts: StaffAccountsTransaction) => Promise<T>): Promise<T> {
    return this.staffUsers.manager.transaction('REPEATABLE READ', (manager) => {
      const staffUsers = manager.getRepository(StaffUser);
      return operation({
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
          const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
          if (Object.keys(defined).length > 0) await rejectDuplicates(staffUsers.update(id, defined));
          return findAccount(staffUsers, id);
        },
      });
    });
  }
}

function findAccount(staffUsers: Repository<StaffUser>, id: string): Promise<StaffAccount | null> {
  return staffUsers.findOne({ select: { id: true, username: true, role: true, active: true }, where: { id } });
}

async function rejectDuplicates<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error: unknown) {
    if (error instanceof QueryFailedError && error.driverError.code === 'ER_DUP_ENTRY') {
      throw new ConflictException('Ya existe una cuenta con ese nombre de usuario.');
    }
    throw error;
  }
}
