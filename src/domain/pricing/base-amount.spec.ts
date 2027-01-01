import { describe, expect, it } from '@jest/globals';
import { calculateBaseAmount, fromCents, nightsBetween, toCents } from './base-amount';

const rate = (day: number, amountUsd: string) => ({ night: `2027-05-${day}`, amountUsd });

describe('calculateBaseAmount', () => {
  it('adds variable rates without needing one for the departure date (CA-046)', () => {
    expect(calculateBaseAmount('2027-05-10', '2027-05-12', [rate(10, '100.00'), rate(11, '120.00')])).toEqual({
      ok: true,
      baseAmountUsd: '220.00',
    });
  });

  it.each([
    { departure: 11, rates: [], reason: 'tarifa_ausente', night: 10 },
    { departure: 13, rates: [rate(10, '100'), rate(12, '120')], reason: 'tarifa_ausente', night: 11 },
    {
      departure: 12,
      rates: [rate(10, '100'), rate(10, '110'), rate(11, '120')],
      reason: 'tarifas_solapadas',
      night: 10,
    },
    { departure: 12, rates: [rate(10, '100')], reason: 'tarifa_ausente', night: 11 },
    { departure: 11, rates: [rate(10, '100'), rate(10, '100')], reason: 'tarifas_solapadas', night: 10 },
  ])('rejects $reason on night $night without any amount (CA-090)', ({ departure, rates, reason, night }) => {
    expect(calculateBaseAmount('2027-05-10', `2027-05-${departure}`, rates)).toEqual({
      ok: false,
      problems: [{ night: `2027-05-${night}`, reason }],
    });
  });

  it('reports every affected night', () => {
    const result = calculateBaseAmount('2027-05-10', '2027-05-13', [rate(11, '1'), rate(11, '2')]);
    expect(result).toEqual({
      ok: false,
      problems: [
        { night: '2027-05-10', reason: 'tarifa_ausente' },
        { night: '2027-05-11', reason: 'tarifas_solapadas' },
        { night: '2027-05-12', reason: 'tarifa_ausente' },
      ],
    });
  });

  it('is exact where binary floating point is not', () => {
    const rates = [rate(10, '0.10'), rate(11, '0.20'), rate(12, '99999999999.99')];
    expect(calculateBaseAmount('2027-05-10', '2027-05-13', rates)).toEqual({
      ok: true,
      baseAmountUsd: '100000000000.29',
    });
  });

  it('refuses a stay without nights', () => {
    expect(() => calculateBaseAmount('2027-05-10', '2027-05-10', [])).toThrow('at least one night');
  });
});

it('lists the nights across month, year and leap-day boundaries', () => {
  expect(nightsBetween('2027-12-31', '2028-01-02')).toEqual(['2027-12-31', '2028-01-01']);
  expect(nightsBetween('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29']);
});

it.each([
  ['100', '100.00'],
  ['100.5', '100.50'],
  ['007.05', '7.05'],
])('normalizes the amount %s as %s', (input, output) => {
  expect(fromCents(toCents(input))).toBe(output);
});
