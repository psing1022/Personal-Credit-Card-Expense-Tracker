// 純日期工具：所有日期都用 'YYYY-MM-DD' 字串在本地時區運算，避免時區偏移。

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function isLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year, month) {
  if (month === 2 && isLeap(year)) return 29;
  return DAYS_IN_MONTH[month - 1];
}

export function clampDay(year, month, day) {
  return Math.min(day, daysInMonth(year, month));
}

export function toISO(year, month, day) {
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

export function toYM(year, month) {
  return `${String(year).padStart(4, '0')}-${pad2(month)}`;
}

export function parseISO(iso) {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12) return null;
  if (d < 1 || d > daysInMonth(y, mo)) return null;
  return { y, m: mo, d };
}

export function isValidISO(iso) {
  return parseISO(iso) !== null;
}

function utcMs(iso) {
  const p = parseISO(iso);
  if (!p) throw new Error(`Invalid date: ${iso}`);
  return Date.UTC(p.y, p.m - 1, p.d);
}

export function addDays(iso, n) {
  const dt = new Date(utcMs(iso) + n * 86400000);
  return toISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function diffDays(fromISO, toISOStr) {
  return Math.round((utcMs(toISOStr) - utcMs(fromISO)) / 86400000);
}

export function todayISO() {
  const now = new Date();
  return toISO(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  return toYM(ny, nm);
}

export function monthOf(iso) {
  return iso.slice(0, 7);
}

export function endOfMonthISO(ym) {
  const [y, m] = ym.split('-').map(Number);
  return toISO(y, m, daysInMonth(y, m));
}

export function weekdayIdx(iso) {
  return new Date(utcMs(iso)).getUTCDay();
}

export function weekdayZh(iso) {
  return WEEKDAYS[weekdayIdx(iso)];
}

export function formatSlash(iso) {
  const p = parseISO(iso);
  return p ? `${p.y}/${p.m}/${p.d}` : iso;
}

export function formatShort(iso) {
  const p = parseISO(iso);
  return p ? `${p.m}/${p.d}` : iso;
}

export function formatMD(iso) {
  const p = parseISO(iso);
  return p ? `${p.m} 月 ${p.d} 日` : iso;
}

export function formatYMD(iso) {
  const p = parseISO(iso);
  return p ? `${p.y} 年 ${p.m} 月 ${p.d} 日` : iso;
}

export function formatYM(ym) {
  return String(ym).replace('-', '/');
}
