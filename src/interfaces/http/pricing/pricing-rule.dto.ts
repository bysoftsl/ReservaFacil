import { BadRequestException } from '@nestjs/common';
import { IsBoolean, IsIn, IsString, Matches, MaxLength } from 'class-validator';
import type { PricingRuleChange } from '../../../application/use-cases/pricing-rules.service';
import type { PricingRuleKind, PricingRuleMode } from '../../../domain/pricing/stay-price';
import { IfPresent } from '../reservations/if-present';

const kinds: PricingRuleKind[] = ['impuesto', 'cargo'];
const modes: PricingRuleMode[] = ['porcentaje', 'fijo_por_estancia', 'fijo_por_noche'];

const IsRuleValue = () =>
  Matches(/^\d{1,11}(\.\d{1,6})?$/, { message: 'value debe ser un texto decimal, por ejemplo "12.5".' });

export class CreatePricingRuleDto {
  @IsIn(kinds)
  kind!: PricingRuleKind;

  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  name!: string;

  @IsIn(modes)
  mode!: PricingRuleMode;

  @IsString()
  @IsRuleValue()
  value!: string;

  @IfPresent()
  @IsBoolean()
  appliesToCharges?: boolean;
}

export class UpdatePricingRuleDto {
  @IfPresent()
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  name?: string;

  @IfPresent()
  @IsIn(modes)
  mode?: PricingRuleMode;

  @IfPresent()
  @IsString()
  @IsRuleValue()
  value?: string;

  @IfPresent()
  @IsBoolean()
  appliesToCharges?: boolean;

  @IfPresent()
  @IsBoolean()
  active?: boolean;
}

export function toRuleChange({ name, mode, value, appliesToCharges, active }: UpdatePricingRuleDto): PricingRuleChange {
  const entries = Object.entries({ name, mode, value, appliesToCharges, active });
  const change = Object.fromEntries(entries.filter(([, field]) => field !== undefined));
  if (Object.keys(change).length === 0) throw new BadRequestException('Indica al menos un dato para modificar.');
  return change;
}
