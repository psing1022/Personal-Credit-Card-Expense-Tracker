import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/dates.js';

test('daysInMonth handles leap years', () => {
  assert.equal(D.daysInMonth(2026, 2), 28);
  assert.equal(D.daysInMonth(2028, 2), 29);
  assert.equal(D.daysInMonth(2100, 2), 28);
  assert.equal(D.daysInMonth(2000, 2), 29);
  assert.equal(D.daysInMonth(2026, 4), 30);
  assert.equal(D.daysInMonth(2026, 12), 31);
});

test('clampDay clamps to the end of short months', () => {
  assert.equal(D.clampDay(2026, 2, 31), 28);
  assert.equal(D.clampDay(2028, 2, 31), 29);
  assert.equal(D.clampDay(2026, 4, 31), 30);
  assert.equal(D.clampDay(2026, 12, 9), 9);
  assert.equal(D.clampDay(2026, 12, 31), 31);
});

test('toISO / parseISO / isValidISO', () => {
  assert.equal(D.toISO(2026, 1, 9), '2026-01-09');
  assert.equal(D.toISO(2026, 12, 27), '2026-12-27');
  assert.deepEqual(D.parseISO('2026-12-27'), { y: 2026, m: 12, d: 27 });
  assert.equal(D.parseISO('2026-02-30'), null);
  assert.equal(D.parseISO('2026-13-01'), null);
  assert.equal(D.parseISO('2026-12-9'), null);
  assert.equal(D.parseISO('not-a-date'), null);
  assert.equal(D.parseISO(null), null);
  assert.equal(D.isValidISO('2026-12-27'), true);
  assert.equal(D.isValidISO(''), false);
  assert.equal(D.isValidISO(undefined), false);
});

test('addDays crosses months, years and leap days', () => {
  assert.equal(D.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(D.addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(D.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(D.addDays('2028-02-29', 1), '2028-03-01');
  assert.equal(D.addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(D.addDays('2026-12-27', 8), '2027-01-04');
});

test('diffDays', () => {
  assert.equal(D.diffDays('2026-12-27', '2027-01-04'), 8);
  assert.equal(D.diffDays('2027-01-04', '2026-12-27'), -8);
  assert.equal(D.diffDays('2026-12-27', '2026-12-27'), 0);
});

test('addMonths handles year boundaries', () => {
  assert.equal(D.addMonths('2026-12', 4), '2027-04');
  assert.equal(D.addMonths('2027-01', -1), '2026-12');
  assert.equal(D.addMonths('2026-12', 12), '2027-12');
  assert.equal(D.addMonths('2026-01', -2), '2025-11');
});

test('monthOf / endOfMonthISO', () => {
  assert.equal(D.monthOf('2026-12-27'), '2026-12');
  assert.equal(D.endOfMonthISO('2026-02'), '2026-02-28');
  assert.equal(D.endOfMonthISO('2028-02'), '2028-02-29');
  assert.equal(D.endOfMonthISO('2026-04'), '2026-04-30');
  assert.equal(D.endOfMonthISO('2026-12'), '2026-12-31');
});

test('weekdayZh', () => {
  assert.equal(D.weekdayZh('2026-12-27'), '日');
  assert.equal(D.weekdayZh('2026-12-28'), '一');
  assert.equal(D.weekdayZh('2027-01-04'), '一');
  assert.equal(D.weekdayZh('2027-01-09'), '六');
});

test('formatters', () => {
  assert.equal(D.formatSlash('2026-01-09'), '2026/1/9');
  assert.equal(D.formatShort('2026-12-27'), '12/27');
  assert.equal(D.formatMD('2026-01-09'), '1 月 9 日');
  assert.equal(D.formatYMD('2026-01-09'), '2026 年 1 月 9 日');
  assert.equal(D.formatYM('2026-12'), '2026/12');
});
