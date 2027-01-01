import { describe, expect, it, jest } from '@jest/globals';
import { QueryFailedError } from 'typeorm';
import type { DataSource } from 'typeorm';
import { inventoryTransaction } from './inventory-transaction';

const failure = (code: string) => new QueryFailedError('SELECT 1', [], Object.assign(new Error(code), { code }));

function createDataSource(guard: object | null = { id: '1' }) {
  const manager = { findOne: async () => guard };
  const transaction = jest.fn(async (_level: string, run: (value: unknown) => Promise<unknown>) => run(manager));
  return { dataSource: { transaction } as unknown as DataSource, transaction };
}

describe('inventoryTransaction', () => {
  it('repeats the whole operation after a deadlock', async () => {
    const { dataSource, transaction } = createDataSource();
    const operation = jest.fn<() => Promise<string>>();
    operation.mockRejectedValueOnce(failure('ER_LOCK_DEADLOCK')).mockResolvedValueOnce('done');
    await expect(inventoryTransaction(dataSource, operation)).resolves.toBe('done');
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['ER_LOCK_DEADLOCK', 3],
    ['ER_LOCK_WAIT_TIMEOUT', 1],
  ])('gives up on %s after %i attempt(s)', async (code, attempts) => {
    const { dataSource, transaction } = createDataSource();
    const operation = jest.fn<() => Promise<string>>().mockRejectedValue(failure(code));
    await expect(inventoryTransaction(dataSource, operation)).rejects.toThrow(code);
    expect(transaction).toHaveBeenCalledTimes(attempts);
  });

  it('does nothing without the guard row', async () => {
    const operation = jest.fn<() => Promise<string>>();
    await expect(inventoryTransaction(createDataSource(null).dataSource, operation)).rejects.toThrow('guard row');
    expect(operation).not.toHaveBeenCalled();
  });
});
