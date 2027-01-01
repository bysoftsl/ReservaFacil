import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { AvailabilityGuard } from '../../dist/infrastructure/persistence/typeorm/entities/availability-guard.entity.js';
import { startTestApi } from './support/test-api.mjs';

test('the migrated schema matches the TypeORM entities', async (t) => {
  const { app } = await startTestApi(t, 'persistence');
  const dataSource = app.get(DataSource);

  const guards = await dataSource.getRepository(AvailabilityGuard).find();
  assert.deepEqual(
    guards.map(({ id }) => id),
    ['1'],
  );

  // Selects every mapped column, so a missing or renamed column fails here.
  for (const { target } of dataSource.entityMetadatas) await dataSource.getRepository(target).find({ take: 1 });
});
