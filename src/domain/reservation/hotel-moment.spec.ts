import { expect, it } from '@jest/globals';
import { isCheckInOpen, isOverdue, isPossibleNoShow } from './hotel-moment';

it.each([
  ['check-in (RF-066)', isCheckInOpen, '14:59', '15:00'],
  ['late departure (RF-068)', isOverdue, '12:29', '12:30'],
  ['possible no-show (RF-071)', isPossibleNoShow, '21:59', '22:00'],
])('%s starts at its exact minute and lasts for the following days', (_name, hasStarted, before, start) => {
  const day = '2027-05-10';
  expect(hasStarted(day, { date: '2027-05-09', time: '23:59' })).toBe(false);
  expect(hasStarted(day, { date: day, time: before })).toBe(false);
  expect(hasStarted(day, { date: day, time: start })).toBe(true);
  expect(hasStarted(day, { date: '2027-05-11', time: '00:00' })).toBe(true);
});
