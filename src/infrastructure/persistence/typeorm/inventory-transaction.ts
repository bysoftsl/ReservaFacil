import { QueryFailedError } from 'typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { withAudit } from './audit-change';
import { AvailabilityGuard } from './entities/availability-guard.entity';

const MAX_ATTEMPTS = 3;

/**
 * Serializes every write that affects availability by locking the inventory guard first (docs/spec.md, RNF-002). The
 * whole operation is repeated if InnoDB chooses it as a deadlock victim, so it must not have other side effects.
 */
export async function inventoryTransaction<T>(
  dataSource: DataSource,
  operation: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await dataSource.transaction('REPEATABLE READ', async (manager) => {
        const guard = await manager.findOne(AvailabilityGuard, {
          where: { id: '1' },
          lock: { mode: 'pessimistic_write' },
        });
        if (!guard) throw new Error('The inventory guard row (id=1) is missing.');
        return withAudit(manager, () => operation(manager));
      });
    } catch (error: unknown) {
      const deadlock = error instanceof QueryFailedError && error.driverError.code === 'ER_LOCK_DEADLOCK';
      if (!deadlock || attempt === MAX_ATTEMPTS) throw error;
    }
  }
}
