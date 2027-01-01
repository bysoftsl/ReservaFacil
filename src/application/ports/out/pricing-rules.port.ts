import type { PricingRule } from '../../../domain/pricing/stay-price';
import type { InventoryPageRequest } from './inventory.port';

export const PRICING_RULES_PORT = Symbol('PRICING_RULES_PORT');

export interface PricingRuleData extends PricingRule {
  /** Only the active rules take part in the calculations. */
  readonly active: boolean;
}

export interface PricingRulesPort {
  find(id: string): Promise<PricingRuleData | null>;
  list(page: InventoryPageRequest): Promise<PricingRuleData[]>;
  listActive(): Promise<PricingRuleData[]>;
  create(data: Omit<PricingRuleData, 'id'>): Promise<PricingRuleData>;
  /** Locks the rule while `change` decides its new values; `null` if it does not exist. */
  update(id: string, change: (current: PricingRuleData) => PricingRuleData): Promise<PricingRuleData | null>;
}
