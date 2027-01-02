import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/money.js';

test('roundMoney and convert', () => {
  assert.equal(M.roundMoney(0.1 + 0.2), 0.3);
  assert.equal(M.roundMoney(1.005), 1.01);
  assert.equal(M.roundMoney(2.675), 2.68);
  assert.equal(M.convert(12000, 0.048395957), 580.75);
  assert.equal(M.convert(300, 0.2375), 71.25);
  assert.equal(M.convert(1, 1.0000005), 1);
});

test('formatting', () => {
  assert.equal(M.formatHKD(1234.5), 'HK$1,234.50');
  assert.equal(M.formatHKD(0), 'HK$0.00');
  assert.equal(M.formatHKD(1234567.891), 'HK$1,234,567.89');
  assert.equal(M.formatHKD(-100), '-HK$100.00');
  assert.equal(M.formatSignedHKD(100), '+HK$100.00');
  assert.equal(M.formatSignedHKD(-100), '-HK$100.00');
  assert.equal(M.formatSignedHKD(0), 'HK$0.00');
  assert.equal(M.formatOriginal(1234.5, 'HKD'), 'HK$1,234.50');
  assert.equal(M.formatOriginal(12000, 'JPY'), 'JPY 12,000.00');
  assert.equal(M.formatOriginal(0.5, 'TWD'), 'TWD 0.50');
  assert.equal(M.formatRate(0.048395957), '0.048396');
  assert.equal(M.formatRate(1.16883), '1.16883');
  assert.equal(M.formatRate(0.5), '0.5');
});

test('currency list', () => {
  for (const code of ['HKD', 'JPY', 'TWD', 'CNY']) {
    assert.equal(M.isSupported(code), true);
    assert.ok(M.currencyName(code).length > 0);
  }
  assert.equal(M.isSupported('XYZ'), false);
  assert.equal(M.isSupported('hkd'), false);
  assert.equal(M.CURRENCIES[0].code, 'HKD');
  assert.equal(M.currencyName('HKD'), '港幣');
  assert.equal(M.currencyName('JPY'), '日圓');
  assert.equal(M.currencyName('TWD'), '新台幣');
  assert.equal(M.currencyName('CNY'), '人民幣');
});
