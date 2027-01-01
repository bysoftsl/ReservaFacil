import { calculateBaseAmount, fromCents, nightsBetween, toCents } from './base-amount';
import type { NightlyRate, RateProblem } from './base-amount';

export type PricingRuleKind = 'impuesto' | 'cargo';
export type PricingRuleMode = 'porcentaje' | 'fijo_por_estancia' | 'fijo_por_noche';

/** A tax or an additional charge, as configured by an administrator. */
export interface PricingRule {
  readonly id: string;
  readonly kind: PricingRuleKind;
  readonly name: string;
  readonly mode: PricingRuleMode;
  /** Decimal string: a percentage ("12.5") or an amount in USD ("5.00"), depending on the mode. */
  readonly value: string;
  /** Only for percentage taxes: whether they are calculated on the base amount plus the charges. */
  readonly appliesToCharges: boolean;
}

/** A rule with the values used in a calculation, which later changes of the rule do not alter. */
export interface PriceConcept extends Omit<PricingRule, 'id'> {
  readonly ruleId: string;
  readonly amountUsd: string;
}

export interface StayPrice {
  readonly nights: readonly NightlyRate[];
  readonly baseAmountUsd: string;
  /** Charges first and then taxes. */
  readonly concepts: readonly PriceConcept[];
  readonly totalUsd: string;
}

export type StayPriceResult =
  ({ readonly ok: true } & StayPrice) | { readonly ok: false; readonly problems: readonly RateProblem[] };

const PERCENTAGE_SCALE = 1_000_000n;

/**
 * RF-046 and RF-048. Each concept is rounded to cents, half a cent up, before adding it, so that the breakdown always
 * matches the total. Taxes are never calculated on other taxes.
 */
export function calculateStayPrice(
  arrival: string,
  departure: string,
  rates: readonly NightlyRate[],
  rules: readonly PricingRule[],
): StayPriceResult {
  const base = calculateBaseAmount(arrival, departure, rates);
  if (!base.ok) return base;

  const stayNights = nightsBetween(arrival, departure);
  const baseCents = toCents(base.baseAmountUsd);
  const amountOf = ({ mode, value }: PricingRule, taxable: bigint): bigint => {
    switch (mode) {
      case 'porcentaje':
        return percentageOf(taxable, value);
      case 'fijo_por_estancia':
        return toCents(value);
      case 'fijo_por_noche':
        return toCents(value) * BigInt(stayNights.length);
    }
  };
  const apply = (kind: PricingRuleKind, chargesCents: bigint) =>
    rules
      .filter((rule) => rule.kind === kind)
      .map((rule) => ({ rule, cents: amountOf(rule, rule.appliesToCharges ? baseCents + chargesCents : baseCents) }));

  const charges = apply('cargo', 0n);
  const taxes = apply('impuesto', sum(charges));
  const applied = [...charges, ...taxes];
  return {
    ok: true,
    nights: stayNights.flatMap((night) =>
      rates.filter((rate) => rate.night === night).map(({ amountUsd }) => ({ night, amountUsd })),
    ),
    baseAmountUsd: base.baseAmountUsd,
    concepts: applied.map(({ rule: { id, kind, name, mode, value, appliesToCharges }, cents }) => ({
      ruleId: id,
      kind,
      name,
      mode,
      value,
      appliesToCharges,
      amountUsd: fromCents(cents),
    })),
    totalUsd: fromCents(baseCents + sum(applied)),
  };
}

/** The value in its canonical form, or `null` if it is not valid for the mode. */
export function normalizeRuleValue(mode: PricingRuleMode, value: string): string | null {
  if (mode !== 'porcentaje') {
    if (!/^\d+(\.\d{1,2}0*)?$/.test(value)) return null;
    const cents = toCents(value.replace(/(\.\d\d)0+$/, '$1'));
    return cents === 0n ? null : fromCents(cents);
  }
  if (!/^\d+(\.\d{1,6})?$/.test(value)) return null;
  const scaled = toScaledPercentage(value);
  if (scaled === 0n || scaled > 100n * PERCENTAGE_SCALE) return null;
  const decimals = String(scaled % PERCENTAGE_SCALE)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return `${scaled / PERCENTAGE_SCALE}${decimals && `.${decimals}`}`;
}

function toScaledPercentage(value: string): bigint {
  const [units, decimals = ''] = value.split('.');
  return BigInt(units) * PERCENTAGE_SCALE + BigInt(decimals.padEnd(6, '0'));
}

function percentageOf(cents: bigint, percentage: string): bigint {
  const divisor = 100n * PERCENTAGE_SCALE;
  return (cents * toScaledPercentage(percentage) + divisor / 2n) / divisor;
}

function sum(amounts: readonly { cents: bigint }[]): bigint {
  return amounts.reduce((total, { cents }) => total + cents, 0n);
}
