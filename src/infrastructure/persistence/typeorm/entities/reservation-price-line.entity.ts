import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { PricingRuleKind, PricingRuleMode } from '../../../../domain/pricing/stay-price';
import { PricingRuleEntity, pricingRuleModes } from './pricing-rule.entity';
import { ReservationPrice } from './reservation-price.entity';

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;

/** A night with its rate, or a charge or tax with a copy of the configuration that was applied. */
@Entity({ name: 'reservation_price_line' })
@Index('uq_price_line_position', ['priceId', 'position'], { unique: true })
@Index('ix_price_line_rule', ['ruleId'])
@Check(
  'chk_price_line_kind',
  "(kind = 'noche' AND night IS NOT NULL AND rule_id IS NULL) OR (kind <> 'noche' AND night IS NULL AND rule_id IS NOT NULL AND name IS NOT NULL AND mode IS NOT NULL AND value IS NOT NULL AND applies_to_charges IS NOT NULL)",
)
export class ReservationPriceLine {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'price_id', type: 'bigint', unsigned: true })
  priceId!: string;

  @ManyToOne(() => ReservationPrice, (price) => price.lines, { nullable: false, ...restrict })
  @JoinColumn({ name: 'price_id', foreignKeyConstraintName: 'fk_price_line_price' })
  price!: ReservationPrice;

  @Column({ type: 'smallint', unsigned: true })
  position!: number;

  @Column({ type: 'enum', enum: ['noche', 'cargo', 'impuesto'] })
  kind!: 'noche' | PricingRuleKind;

  @Column({ name: 'amount_usd', type: 'decimal', precision: 19, scale: 2 })
  amountUsd!: string;

  @Column({ type: 'date', nullable: true })
  night!: string | null;

  @Column({ name: 'rule_id', type: 'bigint', unsigned: true, nullable: true })
  ruleId!: string | null;

  @ManyToOne(() => PricingRuleEntity, { nullable: true, ...restrict })
  @JoinColumn({ name: 'rule_id', foreignKeyConstraintName: 'fk_price_line_rule' })
  rule!: PricingRuleEntity | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  name!: string | null;

  @Column({ type: 'enum', enum: pricingRuleModes, nullable: true })
  mode!: PricingRuleMode | null;

  @Column({ type: 'decimal', precision: 19, scale: 6, nullable: true })
  value!: string | null;

  @Column({ name: 'applies_to_charges', type: 'boolean', nullable: true })
  appliesToCharges!: boolean | null;
}
