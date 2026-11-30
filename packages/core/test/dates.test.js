// Calendar and business days (src/generate/dates.js) on the federal holidays of reference-data/federal-holidays.json:
// the counts the notices' deadlines rely on, the holidays and observed days, and a year without data refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs'; import os from 'os'; import path from 'path';
import { addDays, daysBetween, isBusinessDay, holidayOn, businessDaysAfter, addBusinessDays, holidayBetween, HOLIDAYS } from '../src/generate/dates.js';
import { verifiedValueProblems } from '../scripts/check-release-ready.js';

test('business-day counts: the worked examples', () => {
  assert.equal(businessDaysAfter('2026-11-23', '2026-11-30'), 4);   // Thanksgiving inside
  assert.equal(addBusinessDays('2026-11-23', 1), '2026-11-24');
  assert.equal(businessDaysAfter('2026-11-25', '2026-11-30'), 2);
  assert.equal(businessDaysAfter('2026-12-07', '2026-12-28'), 14); // Christmas inside
  assert.equal(addBusinessDays('2026-12-07', 3), '2026-12-10');
  assert.equal(addDays('2026-09-15', 120), '2027-01-13');
  assert.equal(daysBetween('2026-10-30', '2027-03-01'), 122);
});

test('holidays and observed days are not business days; ordinary weekdays are', () => {
  for (const d of ['2026-07-03', '2026-11-26', '2026-12-25', '2027-06-18', '2027-07-05', '2027-12-24', '2027-12-31']) assert.equal(isBusinessDay(d), false, d);
  for (const d of ['2026-11-27', '2026-07-06', '2027-03-01']) assert.equal(isBusinessDay(d), true, d);
  assert.deepEqual(holidayOn('2027-12-31'), { name: "New Year's Day", kind: 'observed' });
  assert.equal(holidayOn('2026-07-04').kind, 'holiday');
  assert.equal(holidayBetween('2026-06-30', '2026-07-06'), true);
  assert.equal(holidayBetween('2026-07-06', '2026-08-31'), false);
});

test('the data: eleven holidays a year, each observed day standing for a holiday, and a year without data refused', () => {
  for (const [y, v] of Object.entries(HOLIDAYS.years)) {
    assert.equal(v.holidays.length, 11, y);
    for (const o of v.observed) assert.ok(v.holidays.some((h) => h.date === o.for) || o.for === `${Number(y) + 1}-01-01`, `${y} ${o.date}`);
  }
  assert.deepEqual(Object.keys(HOLIDAYS.years), ['2026', '2027']);
  assert.throws(() => isBusinessDay('2028-01-04'), (e) => e.key === 'noHolidayData');
  assert.throws(() => isBusinessDay('2028-01-01'), (e) => e.key === 'noHolidayData');   // a weekend too
  assert.throws(() => businessDaysAfter('2027-12-30', '2028-01-04'), (e) => e.key === 'noHolidayData');
  assert.throws(() => addDays('2026-02-30', 1), (e) => e.key === 'badDate');
});

test('check-release-ready refuses an unverified reference value and a holiday year without its source', () => {
  assert.deepEqual(verifiedValueProblems(), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-verified-'));
  try {
    fs.writeFileSync(path.join(dir, 'x.json'), JSON.stringify({ items: [{ a: 1, verified: true }, { a: 2, verified: false }] }));
    fs.writeFileSync(path.join(dir, 'federal-holidays.json'), JSON.stringify({ years: { 2026: { holidays: [], observed: [], verified: true } } }));
    assert.deepEqual(verifiedValueProblems(dir), ['unverified value in x.json: items[1]', 'federal holidays 2026: source, asOf and verified required']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
