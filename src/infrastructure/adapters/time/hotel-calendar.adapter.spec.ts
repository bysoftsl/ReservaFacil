import { afterEach, expect, it, jest } from '@jest/globals';
import { HotelCalendarAdapter } from './hotel-calendar.adapter';

afterEach(() => {
  jest.useRealTimers();
});

it.each([
  ['2027-01-01T04:59:59Z', { date: '2026-12-31', time: '23:59' }],
  ['2027-01-01T05:00:00Z', { date: '2027-01-01', time: '00:00' }],
])('at %s the hotel clock shows %j', (instant, moment) => {
  jest.useFakeTimers({ now: new Date(instant) });
  expect(new HotelCalendarAdapter().now()).toEqual(moment);
});
