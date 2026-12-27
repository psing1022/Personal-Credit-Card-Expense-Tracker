import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupRate, parseCurrencyApi, RateError } from '../js/rates.js';

const PRIMARY = 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api';
const url = (d) => `${PRIMARY}@${d}/v1/currencies/jpy.json`;
const fb = (d) => `https://${d}.currency-api.pages.dev/v1/currencies/jpy.json`;
const latestUrl = `${PRIMARY}@latest/v1/currencies/jpy.json`;
const latestFb = 'https://latest.currency-api.pages.dev/v1/currencies/jpy.json';
const data = (date, rate) => ({ date, jpy: { hkd: rate, usd: 0.1 } });

test('parseCurrencyApi', () => {
  assert.equal(parseCurrencyApi(data('2026-12-27', 0.0484), 'JPY'), 0.0484);
  assert.equal(parseCurrencyApi(data('2026-12-27', 0.0484), 'jpy'), 0.0484);
  assert.equal(parseCurrencyApi({ date: 'x', jpy: {} }, 'JPY'), null);
  assert.equal(parseCurrencyApi({ jpy: { hkd: 0 } }, 'JPY'), null);
  assert.equal(parseCurrencyApi({ jpy: { hkd: '0.05' } }, 'JPY'), null);
  assert.equal(parseCurrencyApi({ jpy: { hkd: -1 } }, 'JPY'), null);
  assert.equal(parseCurrencyApi(null, 'JPY'), null);
});

test('HKD needs no lookup', async () => {
  const res = await lookupRate({
    currency: 'HKD',
    date: '2026-12-27',
    today: '2026-12-27',
    cache: {},
    fetchJson: () => {
      throw new Error('should not fetch');
    },
  });
  assert.deepEqual(res, { rate: 1, rateDate: '2026-12-27', source: 'fixed' });
});

test('primary date URL success, then served from cache', async () => {
  const cache = {};
  const calls = [];
  const fetchJson = async (u) => {
    calls.push(u);
    if (u === url('2026-12-27')) return data('2026-12-27', 0.0484);
    throw new Error('404');
  };
  const res = await lookupRate({ currency: 'JPY', date: '2026-12-27', today: '2026-12-27', cache, fetchJson });
  assert.deepEqual(res, { rate: 0.0484, rateDate: '2026-12-27', source: 'auto' });
  assert.deepEqual(calls, [url('2026-12-27')]);
  assert.deepEqual(cache['JPY:2026-12-27'], { rate: 0.0484, date: '2026-12-27' });

  calls.length = 0;
  const res2 = await lookupRate({ currency: 'JPY', date: '2026-12-27', today: '2026-12-27', cache, fetchJson });
  assert.equal(res2.rate, 0.0484);
  assert.equal(calls.length, 0);
});

test('falls back to the pages.dev host for the same date', async () => {
  const cache = {};
  const calls = [];
  const fetchJson = async (u) => {
    calls.push(u);
    if (u === fb('2026-12-27')) return data('2026-12-27', 0.0484);
    throw new Error('nope');
  };
  const res = await lookupRate({ currency: 'JPY', date: '2026-12-27', today: '2026-12-27', cache, fetchJson });
  assert.equal(res.rate, 0.0484);
  assert.equal(res.rateDate, '2026-12-27');
  assert.deepEqual(calls, [url('2026-12-27'), fb('2026-12-27')]);
});

test('walks back day by day when the date has no data', async () => {
  const cache = {};
  const calls = [];
  const fetchJson = async (u) => {
    calls.push(u);
    if (u === url('2026-12-25')) return data('2026-12-25', 0.048);
    throw new Error('404');
  };
  const res = await lookupRate({ currency: 'JPY', date: '2026-12-27', today: '2026-12-27', cache, fetchJson });
  assert.deepEqual(res, { rate: 0.048, rateDate: '2026-12-25', source: 'auto' });
  assert.equal(calls.length, 5);
  assert.deepEqual(cache['JPY:2026-12-25'], { rate: 0.048, date: '2026-12-25' });
  assert.equal(cache['JPY:2026-12-27'], undefined);
});

test('invalid rates are skipped and the previous day is used', async () => {
  const cache = {};
  const fetchJson = async (u) => {
    if (u === url('2026-12-27')) return { date: '2026-12-27', jpy: { hkd: 0 } };
    if (u === url('2026-12-26')) return data('2026-12-26', 0.049);
    throw new Error('404');
  };
  const res = await lookupRate({ currency: 'JPY', date: '2026-12-27', today: '2026-12-27', cache, fetchJson });
  assert.equal(res.rateDate, '2026-12-26');
  assert.equal(res.rate, 0.049);
});

test('gives up after 8 failed days and throws RateError', async () => {
  const cache = {};
  const calls = [];
  const fetchJson = async (u) => {
    calls.push(u);
    throw new Error('404');
  };
  await assert.rejects(
    () => lookupRate({ currency: 'JPY', date: '2026-12-27', today: '2026-12-27', cache, fetchJson }),
    (err) => err instanceof RateError,
  );
  assert.equal(calls.length, 16);
  assert.equal(Object.keys(cache).length, 0);
});

test('future dates use the latest endpoint and are cached for the day', async () => {
  const cache = {};
  const calls = [];
  const fetchJson = async (u) => {
    calls.push(u);
    if (u === latestUrl) return data('2026-12-26', 0.0484);
    throw new Error('404');
  };
  const res = await lookupRate({ currency: 'JPY', date: '2027-01-10', today: '2026-12-27', cache, fetchJson });
  assert.deepEqual(res, { rate: 0.0484, rateDate: '2026-12-26', source: 'auto' });
  assert.deepEqual(calls, [latestUrl]);
  assert.equal(cache['JPY:latest'].fetchedOn, '2026-12-27');
  assert.deepEqual(cache['JPY:2026-12-26'], { rate: 0.0484, date: '2026-12-26' });

  calls.length = 0;
  const res2 = await lookupRate({ currency: 'JPY', date: '2027-02-01', today: '2026-12-27', cache, fetchJson });
  assert.equal(res2.rate, 0.0484);
  assert.equal(calls.length, 0);

  calls.length = 0;
  await lookupRate({ currency: 'JPY', date: '2027-02-01', today: '2026-12-28', cache, fetchJson });
  assert.deepEqual(calls, [latestUrl]);
  assert.equal(cache['JPY:latest'].fetchedOn, '2026-12-28');
});

test('latest endpoint falls back to pages.dev host', async () => {
  const cache = {};
  const calls = [];
  const fetchJson = async (u) => {
    calls.push(u);
    if (u === latestFb) return data('2026-12-26', 0.0484);
    throw new Error('404');
  };
  const res = await lookupRate({ currency: 'JPY', date: '2027-01-10', today: '2026-12-27', cache, fetchJson });
  assert.equal(res.rate, 0.0484);
  assert.deepEqual(calls, [latestUrl, latestFb]);
});
