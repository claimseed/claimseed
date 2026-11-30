// commercial-denial-checker.js — a reader of the ERISA denial letter's printed elements alone (the answer key's
// `commercial-denial.*` fields) and, for a post-service letter, its EOB's printed fields, that applies eleven rules of
// 29 CFR 2560.503-1 and 29 CFR 2590.715-2719 (numbered below) as a careful reviewer would. The stock's sentences are
// read as data: each becomes a pattern whose placeholders capture the printed numbers and dates. It never reports
// taglines, Section 1557, the absence of the (j)(5)(iii) statement, a suit deadline, font, OMB lines or the
// plan's grandfather status. The decidability test runs it over every scenario: it must find exactly the planted
// errors, no decoy, and nothing on a clean letter.
import { isBusinessDay } from '../../src/generate/dates.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// a stock sentence as a pattern: each {placeholder} captures what the page prints there
const pattern = (t) => new RegExp(`^${String(t).split(/\{[A-Za-z]+\}/).map(esc).join('(.+?)')}$`);
const read = (t, v) => (v == null ? null : pattern(t).exec(v));
const iso = (mdy) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mdy || ''); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const day = (i) => Date.parse(`${i}T00:00:00Z`) / 86400000;
const plusDays = (i, n) => new Date((day(i) + n) * 86400000).toISOString().slice(0, 10);
const cents = (money) => (money == null ? null : Math.round(Number(String(money).replace(/[$,]/g, '')) * 100));

// The last day to ask for external review for a notice received on `received`: four calendar months later; the first
// day of the fifth month where that day does not exist; then past Saturdays, Sundays and federal holidays.
export function externalReviewFloor(received) {
  const [y, m, d] = received.split('-').map(Number);
  const mm0 = m - 1 + 4; const yy = y + Math.floor(mm0 / 12); const mm = (mm0 % 12) + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  let out = d <= last ? `${yy}-${String(mm).padStart(2, '0')}-${String(d).padStart(2, '0')}` : new Date(Date.UTC(yy, mm, 1)).toISOString().slice(0, 10);
  while (!isBusinessDay(out)) out = plusDays(out, 1);
  return out;
}

/** fields: the letter's key fields; text: data/commercial-denial/stock-content.json; eobText: the commercial EOB's
 * stock; eob: the companion EOB's key fields (post-service letters), or null. Returns [{ kind, fieldRef }]. */
export function checkDenialLetter(fields, text, eobText, eob = null) {
  const f = (k) => fields[`commercial-denial.${k}`] ?? null;
  const out = []; const flag = (kind, k) => out.push({ kind, fieldRef: `commercial-denial.${k}` });
  const final = f('noticeKind') === text.title.final;
  const pre = f('claimType') === text.claimTypes['pre-service'];
  const mn = Object.values(text.medicalNecessity);
  const isMn = mn.some((m) => [m.reason, m.reasonCriteria, m.reasonBare].includes(f('reason')));
  const criteriaApplied = mn.some((m) => m.reasonCriteria === f('reason'));
  const notice = iso(f('date')); const received = iso(f('received'));

  // 1. the time to appeal (initial notices): at least 180 days, counted from receipt
  if (!final) {
    const w = f('appealWindow'); const r = read(text.appealWindow.fromReceipt, w);
    if (w === null) flag('missing-required-section', 'appealWindow');
    else if (!r || Number(r[1]) < 180) flag('wrong-appeal-deadline', 'appealWindow');
  }
  // 2. the appeal decision time, when printed
  const levels = Object.entries(text.appealLevels).find(([, t]) => t === f('appealLevels'))?.[0];
  const dt = f('appealDecisionTime');
  if (dt !== null) {
    const one = read(text.appealDecisionTime.oneLevel, dt); const two = read(text.appealDecisionTime.twoLevels, dt);
    const limit = one ? (pre ? 30 : 60) : (pre ? 15 : 30);
    if (!(one || two) || Number((one || two)[1]) > limit) flag('wrong-appeal-deadline', 'appealDecisionTime');
  }
  // 3. at most two mandatory levels; no fee on any level
  if (levels !== undefined && Number(levels) > 2) flag('misstated-rights', 'appealLevels');
  if (f('voluntaryAppeal') !== null && read(text.voluntaryAppeal.fee, f('voluntaryAppeal'))) flag('misstated-rights', 'voluntaryAppeal');
  // 4. the right to sue, the codes statement and the plan provision; asking for the codes is never an appeal
  for (const k of ['rightToSue', 'codesOnRequest', 'planProvision']) if (f(k) === null) flag('missing-required-section', k);
  if (f('codesOnRequest') === text.codes.countsAsAppeal) flag('misstated-rights', 'codesOnRequest');
  // 5. the claim's identification on a letter about one claim; a printed code needs its meaning
  if (!pre) for (const k of ['dateOfService', 'provider', 'claimAmount', 'denialCode']) if (f(k) === null) flag('missing-required-section', k);
  if (f('denialCode') !== null && f('denialCodeMeaning') === null) flag('missing-required-section', 'denialCodeMeaning');
  // 6. an internal rule the letter shows was applied: set out, or said to be relied on with a free copy; a medical
  // necessity reason: its clinical judgment, or a free-on-request statement
  if (f('internalRule') === text.internalRule.hedged || (criteriaApplied && f('internalRule') !== text.internalRule.clean)) flag('missing-required-section', 'internalRule');
  if (isMn && f('clinicalRationale') === null) flag('missing-clinical-rationale', 'clinicalRationale');
  // 7. external review of a medical-necessity denial: described, and available
  if (isMn) {
    if (f('externalReview') === null) flag('missing-required-section', 'externalReview');
    else if (f('externalReview') === text.externalReview.notAvailable) flag('misstated-rights', 'externalReview');
  }
  // 8. the external review deadline is a floor of four months after receipt; a date counts only where the letter says
  // it is the date for receipt on the notice date; the expedited review within 72 hours
  const dl = f('externalReviewDeadline');
  if (dl !== null) {
    const short = read(text.externalReviewDeadline.shorter, dl);
    const dated = new RegExp(`^${esc(text.externalReviewDeadline.clean)} ${pattern(text.externalReviewDeadline.dated).source.slice(1)}`).exec(dl);
    if (short && notice && plusDays(notice, Number(short[1])) < externalReviewFloor(notice)) flag('wrong-appeal-deadline', 'externalReviewDeadline');
    else if (dated) { const on = iso(dated[1]); const last = iso(dated[2]); if (on && last && last < externalReviewFloor(on)) flag('wrong-appeal-deadline', 'externalReviewDeadline'); }
    else if (!short && dl !== text.externalReviewDeadline.clean) flag('wrong-appeal-deadline', 'externalReviewDeadline');
  }
  const ex = f('expeditedExternalReviewTime');
  if (ex !== null) {
    const h = read(text.expedited.hours, ex); const d = read(text.expedited.days, ex);
    if (!(h || d) || (h ? Number(h[1]) : Number(d[1]) * 24) > 72) flag('wrong-appeal-deadline', 'expeditedExternalReviewTime');
  }
  // 9. a final notice: access to documents and the discussion of the decision
  if (final) for (const k of ['documentAccess', 'decisionDiscussion']) if (f(k) === null) flag('missing-required-section', k);
  // 10. an initial decision within 15 days (pre-service) or 30 (post-service) of receipt, or within the extended period
  // where a printed extension, sent before the first period ended, gives the expected date
  if (!final && notice && received) {
    const first = pre ? 15 : 30; const most = pre ? 30 : 45; const took = day(notice) - day(received);
    const ext = f('extensionNotice') !== null ? read(text.extension.notice, f('extensionNotice')) : null;
    const sent = ext && iso(ext[1]); const expected = ext && iso(ext[3]);
    const extended = ext && sent && expected && day(sent) - day(received) < first && day(expected) - day(received) <= most && took <= most && notice <= expected;
    if (took > first && !extended) flag('late-notice', 'date');
  }
  // 11. a letter beside its EOB: the claim the EOB prints under the same number
  if (eob && f('claimNumber') !== null) {
    const k = Object.keys(eob).map((x) => /^claims\[(\d+)\]\.claimNumber$/.exec(x)).find((m) => m && eob[m[0]] === f('claimNumber'))?.[1];
    if (k !== undefined) {
      const lines = Object.keys(eob).map((x) => new RegExp(`^claims\\[${k}\\]\\.lineItems\\[(\\d+)\\]\\.remark$`).exec(x)).filter(Boolean).map((m) => m[1]);
      const j = lines.find((i) => ['PI', 'PO', 'VL'].includes(eob[`claims[${k}].lineItems[${i}].remark`]));
      const same = { dateOfService: f('dateOfService') === eob[`claims[${k}].lineItems[${j}].date`], provider: f('provider') === eob[`claims[${k}].provider`],
        claimAmount: cents(f('claimAmount')) === cents(eob[`claims[${k}].totals.billed`]), denialCode: f('denialCode') === eob[`claims[${k}].lineItems[${j}].remark`] };
      for (const [x, ok] of Object.entries(same)) if (f(x) !== null && !ok) flag('notice-vs-eob-mismatch', x);
    }
  }
  return out;
}
