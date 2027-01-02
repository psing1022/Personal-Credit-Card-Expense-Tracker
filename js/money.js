// 貨幣定義、金額四捨五入與顯示格式。基準貨幣為港幣 HKD。

export const BASE_CURRENCY = 'HKD';

export const CURRENCIES = [
  { code: 'HKD', name: '港幣' },
  { code: 'JPY', name: '日圓' },
  { code: 'TWD', name: '新台幣' },
  { code: 'CNY', name: '人民幣' },
  { code: 'USD', name: '美元' },
  { code: 'EUR', name: '歐元' },
  { code: 'GBP', name: '英鎊' },
  { code: 'KRW', name: '韓元' },
  { code: 'THB', name: '泰銖' },
  { code: 'SGD', name: '新加坡元' },
  { code: 'MYR', name: '馬來西亞令吉' },
  { code: 'AUD', name: '澳元' },
  { code: 'CAD', name: '加元' },
  { code: 'PHP', name: '菲律賓披索' },
  { code: 'CHF', name: '瑞士法郎' },
  { code: 'NZD', name: '紐西蘭元' },
];

export function currencyName(code) {
  return CURRENCIES.find((c) => c.code === code)?.name || code;
}

export function isSupported(code) {
  return CURRENCIES.some((c) => c.code === code);
}

export function roundMoney(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function convert(amount, rate) {
  return roundMoney(amount * rate);
}

export function formatNumber(n) {
  const v = roundMoney(Number(n) || 0);
  const neg = v < 0;
  const [int, dec] = Math.abs(v).toFixed(2).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}.${dec}`;
}

export function formatHKD(n) {
  const v = roundMoney(Number(n) || 0);
  return v < 0 ? `-HK$${formatNumber(-v)}` : `HK$${formatNumber(v)}`;
}

export function formatSignedHKD(n) {
  const v = roundMoney(Number(n) || 0);
  if (v > 0) return `+${formatHKD(v)}`;
  return formatHKD(v);
}

export function formatOriginal(amount, currency) {
  if (currency === BASE_CURRENCY) return formatHKD(amount);
  return `${currency} ${formatNumber(amount)}`;
}

// 匯率顯示：小數（如 1 JPY = 0.0484 HKD）用 6 位有效數字，足夠估算又不冗長。
export function formatRate(rate) {
  return String(Number(rate.toPrecision(6)));
}
