import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { StaffAccount, StaffAccountsPort, StaffAccountsTransaction } from '../ports/out/staff-accounts.port';
import { StaffAccountsService } from './staff-accounts.service';

const account: StaffAccount = { id: '7', username: 'recepcion', role: 'recepcionista', active: true };

function createService(stored: StaffAccount | null, administrators = ['1']) {
  const find = jest.fn<StaffAccountsPort['find']>().mockResolvedValue(stored);
  const list = jest.fn<StaffAccountsPort['list']>().mockResolvedValue([account]);
  const create = jest.fn<StaffAccountsPort['create']>().mockResolvedValue(account);
  const update = jest.fn<StaffAccountsTransaction['update']>().mockResolvedValue(stored);
  const transaction: StaffAccountsPort['transaction'] = (operation) =>
    operation({ update, lockActiveAdministrators: async () => administrators });
  const hash = jest.fn<(password: string) => Promise<string>>().mockResolvedValue('hashed');
  return {
    service: new StaffAccountsService({ list, find, create, transaction }, { hash }),
    list,
    create,
    update,
    hash,
  };
}

describe('StaffAccountsService', () => {
  it('stores the hash and never the password (RF-004, RNF-005)', async () => {
    const { service, create } = createService(null);

    await service.create({ username: 'recepcion', password: 'una-clave-larga', role: 'recepcionista' });
    expect(create).toHaveBeenCalledWith({ username: 'recepcion', passwordHash: 'hashed', role: 'recepcionista' });
  });

  it('lists the accounts of the requested page (RF-075)', async () => {
    const { service, list } = createService(null);

    await expect(service.list({ limit: 2, after: '5' })).resolves.toEqual([account]);
    expect(list).toHaveBeenCalledWith({ limit: 2, after: '5' });
  });

  it('hashes a new password, and leaves the stored one alone when none is sent (RF-005)', async () => {
    const { service, update, hash } = createService(account);

    await service.update('7', { role: 'administrador' });
    expect(hash).not.toHaveBeenCalled();
    expect(update).toHaveBeenLastCalledWith('7', { role: 'administrador' });
    await service.update('7', { password: 'otra-clave-larga' });
    expect(update).toHaveBeenLastCalledWith('7', { passwordHash: 'hashed' });
  });

  it('deactivates without touching other fields (RF-006)', async () => {
    const { service, update } = createService(account);

    await service.deactivate('7');
    expect(update).toHaveBeenCalledWith('7', { active: false });
  });

  it.each([{ active: false }, { role: 'recepcionista' as const }])(
    'keeps at least one active administrator when applying %j',
    async (change) => {
      const last = createService(account, ['7']);
      await expect(last.service.update('7', change)).rejects.toBeInstanceOf(ConflictException);
      expect(last.update).not.toHaveBeenCalled();

      const withAnother = createService(account, ['1', '7']);
      await withAnother.service.update('7', change);
      expect(withAnother.update).toHaveBeenCalledTimes(1);
    },
  );

  it('still lets the last administrator change other data', async () => {
    const { service, update } = createService(account, ['7']);
    await service.update('7', { username: 'direccion' });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for an unknown account', async () => {
    const { service } = createService(null);

    await expect(service.get('9')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update('9', {})).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.deactivate('9')).rejects.toBeInstanceOf(NotFoundException);
  });
});
