import { Check, Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { PricingRuleKind, PricingRuleMode } from '../../../../domain/pricing/stay-price';

const kinds = ['impuesto', 'cargo'] satisfies PricingRuleKind[];
export const pricingRuleModes = ['porcentaje', 'fijo_por_estancia', 'fijo_por_noche'] satisfies PricingRuleMode[];

@Entity({ name: 'pricing_rule' })
@Check('chk_pricing_rule_value', "value > 0 AND (mode <> 'porcentaje' OR value <= 100)")
@Check('chk_pricing_rule_charges', "applies_to_charges = 0 OR (kind = 'impuesto' AND mode = 'porcentaje')")
export class PricingRuleEntity {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ type: 'enum', enum: kinds })
  kind!: PricingRuleKind;

  // Unique, so that the same tax is not charged twice by mistake.
  @Index('uq_pricing_rule_name', { unique: true })
  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'enum', enum: pricingRuleModes })
  mode!: PricingRuleMode;

  /** A percentage or an amount in USD, depending on the mode. */
  @Column({ type: 'decimal', precision: 19, scale: 6 })
  value!: string;

  @Column({ name: 'applies_to_charges', type: 'boolean' })
  appliesToCharges!: boolean;

  @Column({ type: 'boolean', default: true })
  active!: boolean;
}
