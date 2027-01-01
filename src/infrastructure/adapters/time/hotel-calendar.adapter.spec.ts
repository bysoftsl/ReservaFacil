import { afterEach, expect, it, jest } from '@jest/globals';
import { HotelCalendarAdapter } from './hotel-calendar.adapter';

afterEach(() => {
  jest.useRealTimers();
});

it.each([
  ['2027-01-01T04:59:59Z', '2026-12-31'],
  ['2027-01-01T05:00:00Z', '2027-01-01'],
])('at %s the date in Guayaquil is %s', (instant, date) => {
  jest.useFakeTimers({ now: new Date(instant) });
  expect(new HotelCalendarAdapter().today()).toBe(date);
});
