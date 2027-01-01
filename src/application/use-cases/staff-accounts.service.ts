import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { StaffRole } from '../../domain/stay-state-machine';
import type { InventoryPageRequest } from '../ports/out/inventory.port';
import { PASSWORD_HASHER_PORT } from '../ports/out/password-hasher.port';
import type { PasswordHasherPort } from '../ports/out/password-hasher.port';
import { STAFF_ACCOUNTS_PORT } from '../ports/out/staff-accounts.port';
import type { StaffAccount, StaffAccountChanges, StaffAccountsPort } from '../ports/out/staff-accounts.port';

type CreateStaffAccount = { username: string; password: string; role: StaffRole };
type UpdateStaffAccount = Partial<CreateStaffAccount> & { active?: boolean };

@Injectable()
export class StaffAccountsService {
  constructor(
    @Inject(STAFF_ACCOUNTS_PORT) private readonly accounts: StaffAccountsPort,
    @Inject(PASSWORD_HASHER_PORT) private readonly passwordHasher: Pick<PasswordHasherPort, 'hash'>,
  ) {}

  /** RF-075. */
  list(page: InventoryPageRequest): Promise<StaffAccount[]> {
    return this.accounts.list(page);
  }

  async get(id: string): Promise<StaffAccount> {
    return requireAccount(await this.accounts.find(id));
  }

  async create({ username, password, role }: CreateStaffAccount): Promise<StaffAccount> {
    return this.accounts.create({ username, passwordHash: await this.passwordHasher.hash(password), role });
  }

  async update(id: string, { username, password, role, active }: UpdateStaffAccount): Promise<StaffAccount> {
    const passwordHash = password === undefined ? undefined : await this.passwordHasher.hash(password);
    return this.save(id, { username, passwordHash, role, active });
  }

  async deactivate(id: string): Promise<void> {
    await this.save(id, { active: false });
  }

  private save(id: string, changes: StaffAccountChanges): Promise<StaffAccount> {
    return this.accounts.transaction(async (tx) => {
      if (changes.active === false || changes.role === 'recepcionista') {
        const administrators = await tx.lockActiveAdministrators();
        if (administrators.length === 1 && administrators[0] === id) {
          throw new ConflictException('Debe quedar al menos un administrador activo.');
        }
      }
      return requireAccount(await tx.update(id, changes));
    });
  }
}

function requireAccount(account: StaffAccount | null): StaffAccount {
  if (account === null) throw new NotFoundException('Cuenta no encontrada.');
  return account;
}
