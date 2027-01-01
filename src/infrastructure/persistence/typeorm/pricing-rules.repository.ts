import { Injectable } from '@nestjs/common';
import { DataSource, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type { InventoryPageRequest } from '../../../application/ports/out/inventory.port';
import type { PricingRuleData, PricingRulesPort } from '../../../application/ports/out/pricing-rules.port';
import { normalizeRuleValue } from '../../../domain/pricing/stay-price';
import type { PricingRuleMode } from '../../../domain/pricing/stay-price';
import { withAudit } from './audit-change';
import { PricingRuleEntity } from './entities/pricing-rule.entity';
import { rejectDuplicates } from './reject-duplicates';

@Injectable()
export class TypeOrmPricingRulesRepository implements PricingRulesPort {
  constructor(private readonly dataSource: DataSource) {}

  async find(id: string): Promise<PricingRuleData | null> {
    const row = await this.dataSource.manager.findOne(PricingRuleEntity, { where: { id } });
    return row && toRule(row);
  }

  async list({ after, limit }: InventoryPageRequest): Promise<PricingRuleData[]> {
    const rows = await this.dataSource.manager.find(PricingRuleEntity, {
      where: after ? { id: MoreThan(after) } : {},
      order: { id: 'ASC' },
      take: limit + 1,
    });
    return rows.map(toRule);
  }

  listActive(): Promise<PricingRuleData[]> {
    return listActiveRules(this.dataSource.manager);
  }

  create(data: Omit<PricingRuleData, 'id'>): Promise<PricingRuleData> {
    return this.dataSource.transaction((manager) => withAudit(manager, () => save(manager, data)));
  }

  update(id: string, change: (current: PricingRuleData) => PricingRuleData): Promise<PricingRuleData | null> {
    return this.dataSource.transaction(async (manager) => {
      const row = await manager.findOne(PricingRuleEntity, { where: { id }, lock: { mode: 'pessimistic_write' } });
      return row && withAudit(manager, () => save(manager, change(toRule(row))));
    });
  }
}

export async function listActiveRules(manager: EntityManager): Promise<PricingRuleData[]> {
  const rows = await manager.find(PricingRuleEntity, { where: { active: true }, order: { id: 'ASC' } });
  return rows.map(toRule);
}

/** Removes the decimals that the column adds: "12.500000" is stored for "12.5". */
export function readRuleValue(mode: PricingRuleMode, stored: string): string {
  const value = normalizeRuleValue(mode, stored);
  if (value === null) throw new Error(`Invalid stored value for a pricing rule: ${stored}`);
  return value;
}

async function save(
  manager: EntityManager,
  data: Omit<PricingRuleData, 'id'> & { id?: string },
): Promise<PricingRuleData> {
  return toRule(
    await rejectDuplicates(
      manager.save(PricingRuleEntity, manager.create(PricingRuleEntity, data)),
      'Ya existe un impuesto o cargo con ese nombre.',
    ),
  );
}

function toRule({ id, kind, name, mode, value, appliesToCharges, active }: PricingRuleEntity): PricingRuleData {
  return { id, kind, name, mode, value: readRuleValue(mode, value), appliesToCharges, active };
}
