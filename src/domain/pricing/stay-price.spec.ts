import { describe, expect, it } from '@jest/globals';
import { calculateStayPrice, normalizeRuleValue } from './stay-price';
import type { PricingRule, PricingRuleMode } from './stay-price';

const rule = (change: Partial<PricingRule>): PricingRule => ({
  id: '1',
  kind: 'impuesto',
  name: 'Impuesto',
  mode: 'porcentaje',
  value: '10',
  appliesToCharges: false,
  ...change,
});
const price = (rates: string[], rules: PricingRule[]) => {
  const nights = rates.map((amountUsd, index) => ({ night: `2027-05-${10 + index}`, amountUsd }));
  const result = calculateStayPrice('2027-05-10', `2027-05-${10 + rates.length}`, nights, rules);
  if (!result.ok) throw new Error('The price should have been calculated.');
  return result;
};
const amounts = (rates: string[], rules: PricingRule[]) => {
  const { concepts, totalUsd } = price(rates, rules);
  return [...concepts.map(({ amountUsd }) => amountUsd), totalUsd];
};

describe('calculateStayPrice', () => {
  it('adds the applicable taxes and charges to the base amount (CA-048)', () => {
    const rules = [
      rule({ mode: 'fijo_por_estancia', value: '10.00' }),
      rule({ id: '2', kind: 'cargo', name: 'Limpieza', mode: 'fijo_por_estancia', value: '5.00' }),
    ];
    expect(price(['100.00'], rules)).toEqual({
      ok: true,
      nights: [{ night: '2027-05-10', amountUsd: '100.00' }],
      baseAmountUsd: '100.00',
      concepts: [
        {
          ruleId: '2',
          kind: 'cargo',
          name: 'Limpieza',
          mode: 'fijo_por_estancia',
          value: '5.00',
          appliesToCharges: false,
          amountUsd: '5.00',
        },
        {
          ruleId: '1',
          kind: 'impuesto',
          name: 'Impuesto',
          mode: 'fijo_por_estancia',
          value: '10.00',
          appliesToCharges: false,
          amountUsd: '10.00',
        },
      ],
      totalUsd: '115.00',
    });
  });

  it('has an empty breakdown and no implicit tax without rules', () => {
    expect(price(['100.00', '120.00'], [])).toMatchObject({ concepts: [], totalUsd: '220.00' });
  });

  it('multiplies by the nights only what is charged per night', () => {
    const perNight = rule({ kind: 'cargo', mode: 'fijo_por_noche', value: '2.50' });
    const perStay = rule({ kind: 'cargo', mode: 'fijo_por_estancia', value: '2.50' });
    expect(amounts(['100', '100', '100'], [perNight, perStay])).toEqual(['7.50', '2.50', '310.00']);
  });

  it('calculates a tax on the charges only if it says so, and never on other taxes', () => {
    const service = rule({ kind: 'cargo', value: '10' });
    const onBase = rule({ value: '20' });
    const onBoth = rule({ value: '20', appliesToCharges: true });
    expect(amounts(['100'], [onBase, onBoth, service])).toEqual(['10.00', '20.00', '22.00', '152.00']);
  });

  it.each([
    ['0.10', '5', '0.01'],
    ['0.09', '5', '0.00'],
    ['33.33', '12.5', '4.17'],
    ['100.00', '0.005', '0.01'],
    ['100.00', '0.004999', '0.00'],
    ['99999999999.99', '100', '99999999999.99'],
  ])('rounds half a cent up: %s at %s %% is %s', (base, value, expected) => {
    expect(amounts([base], [rule({ value })])[0]).toBe(expected);
  });

  it('rounds each concept before adding, so that the breakdown matches the total', () => {
    expect(amounts(['0.10'], [rule({ value: '5' }), rule({ value: '5' })])).toEqual(['0.01', '0.01', '0.12']);
  });

  it('gives no amount at all when a rate is missing (CA-090)', () => {
    expect(calculateStayPrice('2027-05-10', '2027-05-11', [], [rule({})])).toEqual({
      ok: false,
      problems: [{ night: '2027-05-10', reason: 'tarifa_ausente' }],
    });
  });
});

it.each<[PricingRuleMode, string, string | null]>([
  ['porcentaje', '12.500000', '12.5'],
  ['porcentaje', '015', '15'],
  ['porcentaje', '0.000001', '0.000001'],
  ['porcentaje', '100', '100'],
  ['porcentaje', '100.000001', null],
  ['porcentaje', '0', null],
  ['porcentaje', '-1', null],
  ['fijo_por_noche', '5', '5.00'],
  ['fijo_por_noche', '5.500000', '5.50'],
  ['fijo_por_estancia', '5.005', null],
  ['fijo_por_estancia', '0.00', null],
  ['fijo_por_estancia', '250', '250.00'],
])('normalizes the value of a "%s" rule: %s', (mode, value, expected) => {
  expect(normalizeRuleValue(mode, value)).toBe(expected);
});
