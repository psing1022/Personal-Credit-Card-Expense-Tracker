import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../js/billing.js';

const card10 = { id: 'c1', name: 'C1', cutoffDay: 10, dueDay: 5 };
const card23 = { id: 'c2', name: 'C2', cutoffDay: 23, dueDay: 13 };
const card31 = { id: 'x', name: 'X', cutoffDay: 31, dueDay: 31 };

test('cutoffInMonth', () => {
  assert.equal(B.cutoffInMonth(card10, '2026-12'), '2026-12-10');
  assert.equal(B.cutoffInMonth(card23, '2026-12'), '2026-12-23');
  assert.equal(B.cutoffInMonth(card31, '2026-02'), '2026-02-28');
  assert.equal(B.cutoffInMonth(card31, '2028-02'), '2028-02-29');
});

test('statementFromCutoff: December statement', () => {
  assert.deepEqual(B.statementFromCutoff(card10, '2026-12-10'), {
    cardId: 'c1',
    cutoff: '2026-12-10',
    periodStart: '2026-11-11',
    periodEnd: '2026-12-10',
    dueDate: '2027-01-05',
  });
});

test('statementForDate: 12/27 belongs to the next cutoff and the following month due date', () => {
  assert.deepEqual(B.statementForDate(card23, '2026-12-27'), {
    cardId: 'c2',
    cutoff: '2027-01-23',
    periodStart: '2026-12-24',
    periodEnd: '2027-01-23',
    dueDate: '2027-02-13',
  });
});

test('statementForDate: cutoff day itself belongs to that statement', () => {
  assert.equal(B.statementForDate(card10, '2026-12-10').cutoff, '2026-12-10');
  const s = B.statementForDate(card23, '2026-12-23');
  assert.equal(s.cutoff, '2026-12-23');
  assert.equal(s.periodStart, '2026-11-24');
  assert.equal(s.dueDate, '2027-01-13');
});

test('statementForDate: the day after cutoff rolls to next month', () => {
  const s = B.statementForDate(card10, '2026-12-11');
  assert.equal(s.cutoff, '2027-01-10');
  assert.equal(s.dueDate, '2027-02-05');
  assert.equal(B.statementForDate(card23, '2026-12-24').cutoff, '2027-01-23');
});

test('statementForDate: 12/27 falls in the period starting the day after the previous cutoff', () => {
  const s = B.statementForDate(card10, '2026-12-27');
  assert.equal(s.cutoff, '2027-01-10');
  assert.equal(s.periodStart, '2026-12-11');
  assert.equal(s.dueDate, '2027-02-05');
});

test('statementForDate: year boundaries', () => {
  const s1 = B.statementForDate(card10, '2026-01-05');
  assert.equal(s1.cutoff, '2026-01-10');
  assert.equal(s1.periodStart, '2025-12-11');
  assert.equal(s1.dueDate, '2026-02-05');
  const s2 = B.statementForDate(card10, '2027-01-01');
  assert.equal(s2.cutoff, '2027-01-10');
  assert.equal(s2.periodStart, '2026-12-11');
  assert.equal(s2.dueDate, '2027-02-05');
});

test('day 31 clamps: periods stay contiguous and due dates clamp', () => {
  assert.equal(B.statementFromCutoff(card31, '2026-02-28').periodStart, '2026-02-01');
  assert.equal(B.statementFromCutoff(card31, '2026-02-28').dueDate, '2026-03-31');
  assert.equal(B.statementFromCutoff(card31, '2026-04-30').periodStart, '2026-04-01');
  assert.equal(B.statementFromCutoff(card31, '2026-04-30').dueDate, '2026-05-31');
  assert.equal(B.statementFromCutoff(card31, '2026-01-31').dueDate, '2026-02-28');
  assert.equal(B.statementForDate(card31, '2026-02-28').cutoff, '2026-02-28');
  assert.equal(B.statementForDate(card31, '2026-03-01').cutoff, '2026-03-31');
});

test('due day 31 clamps into a short next month', () => {
  const card = { id: 'y', name: 'Y', cutoffDay: 30, dueDay: 31 };
  const s = B.statementFromCutoff(card, '2026-01-30');
  assert.equal(s.periodStart, '2025-12-31');
  assert.equal(s.dueDate, '2026-02-28');
});

test('statementsFromMonths lists cutoffs in order', () => {
  const list = B.statementsFromMonths(card10, '2026-10', '2027-01');
  assert.deepEqual(list.map((s) => s.cutoff), ['2026-10-10', '2026-11-10', '2026-12-10', '2027-01-10']);
  assert.deepEqual(list.map((s) => s.dueDate), ['2026-11-05', '2026-12-05', '2027-01-05', '2027-02-05']);
  assert.deepEqual(B.statementsFromMonths(card10, '2027-02', '2027-01'), []);
});

const installment = {
  id: 'f1',
  name: '月費分期',
  cardId: 'c1',
  amount: 250,
  currency: 'HKD',
  cycle: 'monthly',
  day: 20,
  startMonth: '2026-11',
  endMonth: '2027-03',
  active: true,
};

test('occurrencesBetween: monthly installment Nov 2026 - Mar 2027', () => {
  assert.deepEqual(B.occurrencesBetween(installment, '2026-01-01', '2027-12-31'), [
    '2026-11-20',
    '2026-12-20',
    '2027-01-20',
    '2027-02-20',
    '2027-03-20',
  ]);
  assert.deepEqual(B.occurrencesBetween(installment, '2026-12-01', '2027-01-10'), ['2026-12-20']);
  assert.deepEqual(B.occurrencesBetween(installment, '2026-12-01', '2027-01-21'), ['2026-12-20', '2027-01-20']);
  assert.deepEqual(B.occurrencesBetween(installment, '2027-03-21', '2027-12-31'), []);
});

test('occurrencesBetween: clamping, open-ended, yearly, inactive', () => {
  const day31 = { ...installment, id: 'f2', day: 31, startMonth: '2026-01', endMonth: '2026-03' };
  assert.deepEqual(B.occurrencesBetween(day31, '2026-01-01', '2026-12-31'), ['2026-01-31', '2026-02-28', '2026-03-31']);

  const openEnded = { ...installment, id: 'f3', endMonth: null, startMonth: '2026-12' };
  assert.deepEqual(B.occurrencesBetween(openEnded, '2026-01-01', '2027-03-05'), ['2026-12-20', '2027-01-20', '2027-02-20']);

  const yearly = {
    id: 'f4',
    name: '年費',
    cardId: 'c1',
    amount: 1000,
    currency: 'HKD',
    cycle: 'yearly',
    month: 3,
    day: 15,
    startMonth: '2026-01',
    endMonth: '2027-03',
    active: true,
  };
  assert.deepEqual(B.occurrencesBetween(yearly, '2026-01-01', '2028-12-31'), ['2026-03-15', '2027-03-15']);

  const yearlyLateStart = { ...yearly, startMonth: '2026-04', endMonth: null };
  assert.deepEqual(B.occurrencesBetween(yearlyLateStart, '2026-01-01', '2028-12-31'), ['2027-03-15', '2028-03-15']);

  const leap = { ...yearly, month: 2, day: 29, startMonth: '2026-01', endMonth: '2028-12' };
  assert.deepEqual(B.occurrencesBetween(leap, '2026-01-01', '2028-12-31'), ['2026-02-28', '2027-02-28', '2028-02-29']);

  assert.deepEqual(B.occurrencesBetween({ ...installment, active: false }, '2026-01-01', '2028-12-31'), []);
  assert.deepEqual(B.occurrencesBetween({ ...installment, startMonth: '2027-06', endMonth: '2027-04' }, '2026-01-01', '2028-12-31'), []);
  assert.deepEqual(B.occurrencesBetween(installment, '2027-01-01', '2026-12-31'), []);
});

const stmt = B.statementForDate(card23, '2026-12-27');
const hkdTx = (id, cardId, date, amount) => ({
  id,
  cardId,
  date,
  currency: 'HKD',
  amount,
  note: '',
  hkd: amount,
  rate: 1,
  rateDate: date,
  rateSource: 'fixed',
  createdAt: '',
  updatedAt: '',
});
const transactions = [
  hkdTx('t1', 'c2', '2026-12-24', 100),
  hkdTx('t2', 'c2', '2026-12-23', 50),
  hkdTx('t3', 'c2', '2027-01-23', 20),
  hkdTx('t4', 'c1', '2026-12-27', 999),
  hkdTx('t5', 'c2', '2027-01-24', 30),
];
const templates = [
  { id: 'fa', name: '月費甲', cardId: 'c2', amount: 50, currency: 'HKD', cycle: 'monthly', day: 1, startMonth: '2026-12', endMonth: null, active: true },
  { id: 'fv', name: '月費乙', cardId: 'c1', amount: 77, currency: 'HKD', cycle: 'monthly', day: 1, startMonth: '2026-12', endMonth: null, active: true },
  { id: 'fj', name: '外幣月費', cardId: 'c2', amount: 1000, currency: 'JPY', cycle: 'monthly', day: 5, startMonth: '2026-12', endMonth: null, active: true },
  { id: 'fs', name: '略過', cardId: 'c2', amount: 40, currency: 'HKD', cycle: 'monthly', day: 10, startMonth: '2026-12', endMonth: null, active: true },
  { id: 'fo', name: '改金額', cardId: 'c2', amount: 60, currency: 'HKD', cycle: 'monthly', day: 12, startMonth: '2026-12', endMonth: null, active: true },
];
const overrides = {
  'fs|2027-01-10': { skipped: true },
  'fo|2027-01-12': { amount: 80 },
  'other|2027-01-12': { skipped: true },
};

test('buildStatementItems: mixes transactions and fixed occurrences inside the period', () => {
  const calls = [];
  const rateLookup = (currency, date) => {
    calls.push([currency, date]);
    return { rate: 0.05, rateDate: date };
  };
  const res = B.buildStatementItems({ stmt, transactions, templates, overrides, rateLookup });

  assert.deepEqual(res.items.map((i) => `${i.kind}:${i.date}`), [
    'tx:2026-12-24',
    'fixed:2027-01-01',
    'fixed:2027-01-05',
    'fixed:2027-01-12',
    'tx:2027-01-23',
  ]);
  assert.deepEqual(res.items.filter((i) => i.kind === 'tx').map((i) => i.tx.id), ['t1', 't3']);

  const jan1 = res.items.find((i) => i.date === '2027-01-01');
  assert.equal(jan1.hkd, 50);
  assert.equal(jan1.overridden, false);

  const jpy = res.items.find((i) => i.date === '2027-01-05');
  assert.equal(jpy.currency, 'JPY');
  assert.equal(jpy.amount, 1000);
  assert.equal(jpy.hkd, 50);
  assert.equal(jpy.rate, 0.05);

  const modified = res.items.find((i) => i.date === '2027-01-12');
  assert.equal(modified.amount, 80);
  assert.equal(modified.hkd, 80);
  assert.equal(modified.overridden, true);

  assert.deepEqual(calls, [['JPY', '2027-01-05']]);
  assert.equal(res.total, 300);
  assert.equal(res.pendingCount, 0);
});

test('txEffect and buildStatementItems: refunds reduce the statement total', () => {
  assert.equal(B.txEffect(hkdTx('a', 'c2', '2026-12-24', 100)), 100);
  assert.equal(B.txEffect({ ...hkdTx('b', 'c2', '2026-12-24', 100), type: 'refund' }), -100);

  const refund = { ...hkdTx('r1', 'c2', '2026-12-25', 30), type: 'refund' };
  const res = B.buildStatementItems({
    stmt,
    transactions: [hkdTx('t1', 'c2', '2026-12-24', 100), refund, hkdTx('t2', 'c2', '2027-01-23', 20)],
  });
  assert.deepEqual(
    res.items.map((i) => `${i.kind}:${i.date}:${i.effect}`),
    ['tx:2026-12-24:100', 'tx:2026-12-25:-30', 'tx:2027-01-23:20'],
  );
  assert.equal(res.items[1].tx.type, 'refund');
  assert.equal(res.total, 90);
  assert.equal(res.pendingCount, 0);
});

test('buildStatementItems: refund-only statement can be negative and pending count is unchanged', () => {
  const refund = { ...hkdTx('r1', 'c2', '2026-12-25', 80), type: 'refund' };
  const res = B.buildStatementItems({
    stmt,
    transactions: [refund],
    templates: [templates[2]],
    overrides: {},
    rateLookup: () => null,
  });
  assert.equal(res.total, -80);
  assert.equal(res.pendingCount, 1);
});

test('buildStatementItems: missing exchange rate is reported as pending, not zero', () => {
  const res = B.buildStatementItems({
    stmt,
    transactions: [],
    templates: [templates[2]],
    overrides: {},
    rateLookup: () => null,
  });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].hkd, null);
  assert.equal(res.pendingCount, 1);
  assert.equal(res.total, 0);
});

test('buildStatementItems: defaults are safe', () => {
  const res = B.buildStatementItems({ stmt });
  assert.deepEqual(res, { items: [], total: 0, pendingCount: 0 });
});

test('dueLabel / cutoffLabel / statementName', () => {
  assert.equal(B.dueLabel('2027-01-15', '2026-12-27'), '還有 19 天');
  assert.equal(B.dueLabel('2027-01-15', '2027-01-15'), '今日到期');
  assert.equal(B.dueLabel('2027-01-15', '2027-01-17'), '已過 2 天');
  assert.equal(B.cutoffLabel('2027-02-10', '2027-02-03'), '還有 7 天截單');
  assert.equal(B.cutoffLabel('2027-02-10', '2027-02-10'), '今日截單');
  assert.equal(B.statementName('2027-03-15'), '3 月 15 日帳單');
});
