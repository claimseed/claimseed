// dates.js — calendar and business days for the notices' deadlines. A business day is a weekday that is neither a
// federal legal public holiday nor a day observed in its place (reference-data/federal-holidays.json). Dates are ISO
// strings (YYYY-MM-DD), read and written in UTC. A date in a year the data does not list is refused.
import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HOLIDAYS = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../reference-data/federal-holidays.json'), 'utf-8'));
const DAY = 86400000;
const ISO = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const ms = (iso) => {
  if (typeof iso !== 'string' || !ISO.test(iso) || new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) !== iso) throw Object.assign(new Error('invalid date'), { code: 'DATES', key: 'badDate' });
  return Date.parse(`${iso}T00:00:00Z`);
};
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const DAYS = new Map();
for (const y of Object.values(HOLIDAYS.years)) {
  for (const h of y.holidays) DAYS.set(h.date, { name: h.name, kind: 'holiday' });
  for (const o of y.observed) DAYS.set(o.date, { name: o.name, kind: 'observed' });
}
const covered = (d) => {
  if (!Object.prototype.hasOwnProperty.call(HOLIDAYS.years, d.slice(0, 4))) throw Object.assign(new Error('no holiday data for year'), { code: 'DATES', key: 'noHolidayData' });
};

export function addDays(d, n) { if (!Number.isInteger(n)) throw Object.assign(new Error('invalid day count'), { code: 'DATES', key: 'badCount' }); return iso(ms(d) + n * DAY); }
export function daysBetween(a, b) { return Math.round((ms(b) - ms(a)) / DAY); }
export function isWeekend(d) { const w = new Date(ms(d)).getUTCDay(); return w === 0 || w === 6; }
export function holidayOn(d) { ms(d); covered(d); return DAYS.get(d) || null; }
export function isBusinessDay(d) { const h = holidayOn(d); return !isWeekend(d) && h === null; }
// the business days d with a < d <= b
export function businessDaysAfter(a, b) {
  let n = 0; for (let t = ms(a) + DAY; t <= ms(b); t += DAY) if (isBusinessDay(iso(t))) n++;
  return n;
}
// the n-th business day after d (n >= 1)
export function addBusinessDays(d, n) {
  if (!Number.isInteger(n) || n < 1) throw Object.assign(new Error('invalid day count'), { code: 'DATES', key: 'badCount' });
  let t = ms(d); while (n > 0) { t += DAY; if (isBusinessDay(iso(t))) n--; }
  return iso(t);
}
// whether any holiday or observed day d falls with a < d <= b
export function holidayBetween(a, b) {
  for (let t = ms(a) + DAY; t <= ms(b); t += DAY) if (holidayOn(iso(t))) return true;
  return false;
}
