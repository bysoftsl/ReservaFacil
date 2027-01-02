/** Dates of the hotel are `YYYY-MM-DD` texts: they are never converted to the time zone of the device. */
const HOTEL_ZONE = 'America/Guayaquil';
const DAY = 86_400_000;

export function hotelNow(instant = new Date()): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: HOTEL_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

export function countNights(arrival: string, departure: string): number {
  return Math.round((Date.parse(departure) - Date.parse(arrival)) / DAY);
}

export function showDate(date: string, options: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat('es', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...options,
  }).format(new Date(date));
}

export function showInstant(instant: string, options: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat('es', {
    timeZone: HOTEL_ZONE,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...options,
  }).format(new Date(instant));
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Amounts are decimal texts, as in the API. */
export function showUsd(amount: string): string {
  return `$${amount.replace(/\B(?=(\d{3})+(?=\.))/g, ',')}`;
}

/** What a person types, with a comma or a point for the cents, or `null` if it is not an amount above zero. */
export function parseUsd(typed: string): string | null {
  const match = /^(\d{1,11})(?:[.,](\d{1,2}))?$/.exec(typed.trim());
  if (match === null) return null;
  const amount = `${BigInt(match[1])}.${(match[2] ?? '').padEnd(2, '0')}`;
  return amount === '0.00' ? null : amount;
}

/** As `parseUsd`, for a percentage above 0 and up to 100, with at most 6 decimals. */
export function parsePercentage(typed: string): string | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,6}))?$/.exec(typed.trim());
  if (match === null) return null;
  const decimals = (match[2] ?? '').replace(/0+$/, '');
  const percentage = `${Number(match[1])}${decimals && `.${decimals}`}`;
  return Number(percentage) > 0 && Number(percentage) <= 100 ? percentage : null;
}

export function compareUsd(a: string, b: string): number {
  const difference = BigInt(a.replace('.', '')) - BigInt(b.replace('.', ''));
  return difference === 0n ? 0 : difference > 0n ? 1 : -1;
}
