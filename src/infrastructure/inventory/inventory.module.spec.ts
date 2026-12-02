import { describe, expect, it } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { allowInventoryTestWrites } from './inventory.module';

describe('inventory test-only writes', () => {
  it('requires an explicit opt-in even in tests', () => {
    expect(allowInventoryTestWrites(new ConfigService({ NODE_ENV: 'test', INVENTORY_TEST_WRITES: 'false' }))).toBe(
      false,
    );
    expect(allowInventoryTestWrites(new ConfigService({ NODE_ENV: 'test', INVENTORY_TEST_WRITES: 'true' }))).toBe(true);
  });

  it.each(['development', 'production', ''])('rejects enabling restricted writes in "%s"', (NODE_ENV) => {
    expect(() => allowInventoryTestWrites(new ConfigService({ NODE_ENV, INVENTORY_TEST_WRITES: 'true' }))).toThrow(
      'only allowed with NODE_ENV=test',
    );
  });

  it('rejects invalid flag values instead of interpreting them as false', () => {
    expect(() => allowInventoryTestWrites(new ConfigService({ INVENTORY_TEST_WRITES: 'yes' }))).toThrow(
      'INVENTORY_TEST_WRITES must be true or false.',
    );
  });
});
