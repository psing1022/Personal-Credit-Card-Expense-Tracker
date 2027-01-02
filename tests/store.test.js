import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../js/store.js';

function sampleState() {
  return {
    version: 1,
    cards: [
      { id: 'c1', name: 'C1', label: 'Visa', cutoffDay: 10, dueDay: 5, color: '#4f46e5' },
      { id: 'c2', name: 'C2', label: '', cutoffDay: 23, dueDay: 13, color: '#d97706' },
    ],
    transactions: [
      {
        id: 't1',
        cardId: 'c1',
        date: '2026-12-27',
        currency: 'JPY',
        amount: 1000,
        note: '晚餐',
        hkd: 48.4,
        rate: 0.0484,
        rateDate: '2026-12-26',
        rateSource: 'auto',
        type: 'purchase',
        createdAt: '2026-12-27T10:00:00.000Z',
        updatedAt: '2026-12-27T10:00:00.000Z',
      },
      {
        id: 't2',
        cardId: 'c2',
        date: '2026-12-20',
        currency: 'HKD',
        amount: 25,
        note: '',
        hkd: 25,
        rate: 1,
        rateDate: '2026-12-20',
        rateSource: 'fixed',
        type: 'purchase',
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
      },
    ],
    fixed: [
      { id: 'f1', name: '月費分期', cardId: 'c1', amount: 250, currency: 'HKD', cycle: 'monthly', day: 20, startMonth: '2026-11', endMonth: '2027-03', active: true },
      { id: 'f2', name: '年費', cardId: 'c2', amount: 500, currency: 'HKD', cycle: 'yearly', month: 3, day: 1, startMonth: '2026-01', endMonth: null, active: true },
    ],
    overrides: {
      'f1|2027-01-20': { amount: 300 },
      'f2|2027-03-01': { skipped: true },
      'fx|2027-01-01': { skipped: true },
    },
    rates: {
      'JPY:2026-12-26': { rate: 0.0484, date: '2026-12-26' },
      'JPY:latest': { rate: 0.0484, date: '2026-12-26', fetchedOn: '2026-12-27' },
    },
    settings: {},
  };
}

test('defaultState is valid and empty', () => {
  const st = S.defaultState();
  assert.equal(st.version, 1);
  assert.deepEqual(st.cards, []);
  assert.deepEqual(st.transactions, []);
  assert.deepEqual(st.fixed, []);
  assert.deepEqual(st.overrides, {});
  assert.deepEqual(st.rates, {});
  assert.deepEqual(st.settings, {});
  assert.equal(S.parseBackup(JSON.stringify(st)).ok, true);
});

test('parseBackup accepts a serialized state and returns the same data', () => {
  const st = sampleState();
  const res = S.parseBackup(JSON.stringify(st));
  assert.equal(res.ok, true);
  assert.deepEqual(res.state, st);
  const res2 = S.parseBackup(st);
  assert.equal(res2.ok, true);
});

test('parseBackup rejects bad input', () => {
  assert.equal(S.parseBackup('not json').ok, false);
  assert.equal(S.parseBackup('[]').ok, false);
  assert.equal(S.parseBackup('{}').ok, false);
  assert.equal(S.parseBackup('null').ok, false);
  assert.equal(S.parseBackup('').ok, false);

  const wrongVersion = { ...sampleState(), version: 2 };
  assert.equal(S.parseBackup(JSON.stringify(wrongVersion)).ok, false);

  const badCard = sampleState();
  badCard.cards[0].cutoffDay = 40;
  assert.equal(S.parseBackup(JSON.stringify(badCard)).ok, false);

  const badTxCurrency = sampleState();
  badTxCurrency.transactions[0].currency = 'XYZ';
  assert.equal(S.parseBackup(JSON.stringify(badTxCurrency)).ok, false);

  const badTxHkd = sampleState();
  badTxHkd.transactions[0].hkd = 'abc';
  assert.equal(S.parseBackup(JSON.stringify(badTxHkd)).ok, false);

  const badTxDate = sampleState();
  badTxDate.transactions[0].date = '2026-02-30';
  assert.equal(S.parseBackup(JSON.stringify(badTxDate)).ok, false);

  const badTxType = sampleState();
  badTxType.transactions[0].type = 'charge';
  assert.equal(S.parseBackup(JSON.stringify(badTxType)).ok, false);

  const badFixed = sampleState();
  badFixed.fixed[0].startMonth = '2026-13';
  assert.equal(S.parseBackup(JSON.stringify(badFixed)).ok, false);

  const badFixedEnd = sampleState();
  badFixedEnd.fixed[0].endMonth = '2026-01';
  assert.equal(S.parseBackup(JSON.stringify(badFixedEnd)).ok, false);

  const badYearly = sampleState();
  delete badYearly.fixed[1].month;
  assert.equal(S.parseBackup(JSON.stringify(badYearly)).ok, false);

  const badOverride = sampleState();
  badOverride.overrides['f1|2027-01-20'] = { amount: -5 };
  assert.equal(S.parseBackup(JSON.stringify(badOverride)).ok, false);

  const badOverrideKey = sampleState();
  badOverrideKey.overrides['f1'] = { skipped: true };
  assert.equal(S.parseBackup(JSON.stringify(badOverrideKey)).ok, false);

  const badRate = sampleState();
  badRate.rates['JPY:2026-12-26'] = { rate: 0, date: '2026-12-26' };
  assert.equal(S.parseBackup(JSON.stringify(badRate)).ok, false);
});

test('parseBackup accepts old transactions without type and defaults to purchase', () => {
  const st = sampleState();
  delete st.transactions[0].type;
  const res = S.parseBackup(JSON.stringify(st));
  assert.equal(res.ok, true);
  assert.equal(res.state.transactions[0].type, 'purchase');
  assert.equal(res.state.transactions[1].type, 'purchase');
});

test('parseBackup preserves refund transactions', () => {
  const st = sampleState();
  st.transactions[0].type = 'refund';
  const res = S.parseBackup(JSON.stringify(st));
  assert.equal(res.ok, true);
  assert.equal(res.state.transactions[0].type, 'refund');
  assert.deepEqual(res.state, st);
});

test('parseBackup keeps only known settings fields', () => {
  const st = sampleState();
  st.settings = { lastExportAt: '2026-12-27T10:00:00.000Z', injected: 'x' };
  const res = S.parseBackup(JSON.stringify(st));
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.settings, { lastExportAt: '2026-12-27T10:00:00.000Z' });
});

test('deleteCardCascade removes card, its transactions, its templates and their overrides', () => {
  const st = sampleState();
  st.transactions[0].type = 'refund';
  S.deleteCardCascade(st, 'c1');
  assert.deepEqual(st.cards.map((c) => c.id), ['c2']);
  assert.deepEqual(st.transactions.map((t) => t.id), ['t2']);
  assert.deepEqual(st.fixed.map((f) => f.id), ['f2']);
  assert.deepEqual(Object.keys(st.overrides).sort(), ['f2|2027-03-01', 'fx|2027-01-01']);
  assert.equal(st.rates['JPY:2026-12-26'].rate, 0.0484);
});

test('saveState / loadState round trip with a fake storage', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  const st = sampleState();
  S.saveState(st, storage);
  const loaded = S.loadState(storage);
  assert.deepEqual(loaded, st);
  assert.equal(S.loadState({ getItem: () => null, setItem: () => {} }).version, 1);
  assert.equal(S.loadState({ getItem: () => '{bad', setItem: () => {} }).cards.length, 0);
});
