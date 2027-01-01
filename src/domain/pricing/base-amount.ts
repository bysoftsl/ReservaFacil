/** Calendar dates are YYYY-MM-DD strings; amounts are decimal strings in USD, added as whole cents. */
export interface NightlyRate {
  readonly night: string;
  readonly amountUsd: string;
}

export interface RateProblem {
  readonly night: string;
  readonly reason: 'tarifa_ausente' | 'tarifas_solapadas';
}

export type BaseAmountResult =
  | { readonly ok: true; readonly baseAmountUsd: string }
  | { readonly ok: false; readonly problems: readonly RateProblem[] };

const DAY_IN_MS = 86_400_000;

/** Nights of the stay [arrival, departure): the departure date is not a night. */
export function nightsBetween(arrival: string, departure: string): string[] {
  const nights: string[] = [];
  const end = Date.parse(departure);
  for (let day = Date.parse(arrival); day < end; day += DAY_IN_MS) {
    nights.push(new Date(day).toISOString().slice(0, 10));
  }
  return nights;
}

export function toCents(amount: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) throw new Error(`Invalid USD amount: ${amount}`);
  return BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

export function fromCents(cents: bigint): string {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

/**
 * Adds exactly one rate per night (RF-046). Any night without a rate, or with several even if they are equal, rejects
 * the whole calculation without a partial amount (RF-074).
 */
export function calculateBaseAmount(
  arrival: string,
  departure: string,
  rates: readonly NightlyRate[],
): BaseAmountResult {
  const nights = nightsBetween(arrival, departure);
  if (nights.length === 0) throw new Error('The stay must include at least one night.');

  let total = 0n;
  const problems: RateProblem[] = [];
  for (const night of nights) {
    const applicable = rates.filter((rate) => rate.night === night);
    if (applicable.length === 1) total += toCents(applicable[0].amountUsd);
    else problems.push({ night, reason: applicable.length === 0 ? 'tarifa_ausente' : 'tarifas_solapadas' });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, baseAmountUsd: fromCents(total) };
}
