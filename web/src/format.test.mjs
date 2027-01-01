import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, compareUsd, countNights, hotelNow, parseUsd, showDate, showUsd } from './format.ts';

test('the date and time are those of the hotel, not of the device', () => {
  assert.deepEqual(hotelNow(new Date('2027-01-02T04:59:00Z')), { date: '2027-01-01', time: '23:59' });
  assert.deepEqual(hotelNow(new Date('2027-01-02T05:00:00Z')), { date: '2027-01-02', time: '00:00' });
});

test('calendar dates cross months, years and clock changes', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(countNights('2027-03-10', '2027-04-02'), 23);
  assert.match(showDate('2027-01-01'), /^vie.*1 ene/);
});

test('amounts accept a comma or a point, and nothing ambiguous', () => {
  const cases = { 45: '45.00', '45,5': '45.50', ' 045.05 ': '45.05', 0.01: '0.01' };
  for (const [typed, amount] of Object.entries(cases)) assert.equal(parseUsd(typed), amount, typed);
  for (const typed of ['', '0', '0,00', '-5', '1.000,50', '1,000', '5.', 'a', '1e3', '123456789012']) {
    assert.equal(parseUsd(typed), null, typed);
  }
});

test('amounts are compared and shown without losing cents', () => {
  assert.equal(compareUsd('100.00', '99.99'), 1);
  assert.equal(compareUsd('9999999999999999.01', '9999999999999999.02'), -1);
  assert.equal(compareUsd('5.00', '5.00'), 0);
  assert.equal(showUsd('1234567.80'), '$1,234,567.80');
  assert.equal(showUsd('0.50'), '$0.50');
});
