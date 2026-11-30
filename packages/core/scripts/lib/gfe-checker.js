// gfe-checker.js — a reader of the Good Faith Estimate's printed fields alone (the answer key's `gfe.*` fields) and, on
// a scheduled estimate, the self-pay statement's, that applies eleven rules of 45 CFR 149.610 and 149.620 (numbered
// below) as a careful reviewer would. It reads as data the estimate's stock forms (data/gfe/stock-content.json) and
// the reference values (reference-data/gfe/reference.json), and counts business days with the shared calendar
// (src/generate/dates.js). It never reports diagnosis-code presence, the OMB number (beyond rule 11), the fee, the
// window's start date, electronic delivery or group-plan coverage. The decidability test runs it over every scenario:
// it must find exactly the keyed items, no decoy, nothing on the clean estimate, and nothing undecidable.
import { businessDaysAfter, holidayBetween } from '../../src/generate/dates.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const squash = (s) => String(s).replace(/\s+/g, ' ').trim();
const pattern = (t) => new RegExp(`^${String(t).split(/\{[A-Za-z]+\}/).map(esc).join('(.+?)')}$`);
const iso = (mdy) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mdy || ''); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const longIso = (s) => { const t = Date.parse(`${s} UTC`); return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10); };
const plusMonths = (d, n) => { const [y, m, day] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, day)).toISOString().slice(0, 10); };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cents = (x) => Math.round(x * 100);

/** fields: the estimate's key fields; text: its stock; ref: its reference values; bill: the statement's key fields on
 * a scheduled estimate, else null. Returns { found: [{ kind, fieldRef }], undecidable: [reason] }. */
export function checkGfeNotice(fields, { text, ref, bill = null }) {
  const f = (k) => (fields[`gfe.${k}`] === undefined ? undefined : fields[`gfe.${k}`]);
  const found = []; const undecidable = [];
  const flag = (kind, k) => { if (!found.some((x) => x.kind === kind && x.fieldRef === `gfe.${k}`)) found.push({ kind, fieldRef: `gfe.${k}` }); };
  const lines = []; for (let j = 0; f(`lines[${j}].description`) !== undefined; j++) lines.push(j);
  const D = text.disclaimers;

  // 11. what claimseed never prints: a practice outside the federally enforced states, a coverage line other than the
  // two the estimate states, an OMB number, a diagnosis code outside the six, a discount other than the stated one
  const state = /, ([A-Z]{2}) \d{5}$/.exec(f('provider.location') || '')?.[1];
  if (!ref.federalStates.states.some((s) => s.state === state)) undecidable.push('provider state');
  if (!Object.values(text.coverage).includes(f('patientCoverage'))) undecidable.push('coverage');
  if (f('ombNumber') !== null) undecidable.push('omb number');
  const codes = Object.values(ref.diagnosisCodes.codes);
  if (lines.some((j) => !codes.includes(f(`lines[${j}].diagnosisCode`)))) undecidable.push('diagnosis code');
  const discount = f('selfPayDiscount') === null ? null : pattern(text.discount).exec(f('selfPayDiscount'));
  if (f('selfPayDiscount') !== null && !discount) undecidable.push('discount');

  // 1. the patient's and provider's identifiers, each line's code and expected charge
  if (f('patientDob') === null) flag('missing-required-section', 'patientDob');
  if (f('provider.npi') === null) flag('missing-required-section', 'provider.npi');
  if (f('provider.tin') === null) flag('missing-required-section', 'provider.tin');
  for (const j of lines) {
    if (f(`lines[${j}].serviceCode`) === null) flag('missing-required-section', `lines[${j}]`);
    if (num(f(`lines[${j}].expectedCharge`)) === null) flag('missing-required-section', `lines[${j}]`);
  }
  // 2. the disclaimers; the dispute block whole, or its where-to-find part and its quality sentence
  for (const k of ['additionalItems', 'estimateOnly', 'notContract']) if (f(`disclaimer.${k}`) === null) flag('missing-required-section', `disclaimer.${k}`);
  const parts = ['threshold', 'window', 'info', 'quality'];
  const disputeGone = parts.every((p) => f(`disclaimer.dispute.${p}`) === null);
  if (disputeGone) flag('missing-required-section', 'disclaimer.dispute');
  else {
    const info = f('disclaimer.dispute.info');
    if (info === null || ![ref.contacts.web, ref.contacts.email, ref.contacts.phone].every((c) => info.includes(c))) flag('missing-required-section', 'disclaimer.dispute.info');
    if (f('disclaimer.dispute.quality') === null) flag('missing-required-section', 'disclaimer.dispute.quality');
  }
  // 3. care to be scheduled separately: the disclaimer above the list, and how to get an estimate for it
  if (f('separatelyScheduled.items[0]') !== undefined) {
    const disc = f('separatelyScheduled.disclaimer');
    if (disc === null) flag('missing-required-section', 'separatelyScheduled.disclaimer');
    if (f('separatelyScheduled.howToObtain') === null && (disc === null || squash(disc) === squash(text.separate.disclaimer))) flag('missing-required-section', 'separatelyScheduled.howToObtain');
  }
  if (!disputeGone) {
    // 4. the dispute threshold: $400 over this provider's estimate
    const th = f('disclaimer.dispute.threshold') || '';
    const m = pattern(D.dispute.threshold).exec(th);
    if (!m || squash(m[1]) !== `$${ref.rules.disputeThreshold.toFixed(2)}`) flag('misstated-rights', 'disclaimer.dispute.threshold');
    // 5. the window: 120 calendar days (from receiving the bill or from its date)
    const w = f('disclaimer.dispute.window') || '';
    const wm = pattern(D.dispute.window).exec(w) || pattern(D.dispute.windowFromBillDate).exec(w);
    if (!wm || Number(wm[1]) !== ref.rules.disputeWindowDays) flag('wrong-appeal-deadline', 'disclaimer.dispute.window');
  }
  // 6. not a contract: never a binding quote or a must-use statement
  const nc = f('disclaimer.notContract');
  if (nc !== null && squash(nc) !== squash(D.notContract)) flag('misstated-rights', 'disclaimer.notContract');
  // 7. a recurring estimate covers 12 months or less
  const scope = f('recurringScope');
  if (scope) {
    const keys = [...text.recurring.matchAll(/\{([A-Za-z]+)\}/g)].map((x) => x[1]); const sm = pattern(text.recurring).exec(scope);
    const start = sm && iso(sm[1 + keys.indexOf('start')]); const end = sm && iso(sm[1 + keys.indexOf('end')]);
    if (!start || !end) undecidable.push('recurring scope');
    else if (end > plusMonths(start, ref.rules.recurringMonths)) flag('misstated-rights', 'recurringScope');
  }
  // 8. the estimate's timing (business days: weekdays less federal holidays and observed days)
  const issue = iso(f('issueDate')); const sched = iso(f('schedulingDate')); const service = iso(f('serviceDate')); const asked = iso(f('requestDate'));
  let lead = null;
  if (sched && service) {
    lead = businessDaysAfter(sched, service);
    if (lead < ref.rules.leadBands[0]) undecidable.push('lead under 3 business days');
    else if (issue > service) flag('late-notice', 'issueDate');
    else {
      const deadline = lead >= ref.rules.leadBands[1] ? ref.rules.deadlineBusinessDays.lead10plus : ref.rules.deadlineBusinessDays.lead3to9;
      const past = businessDaysAfter(sched, issue) - deadline;
      if (past >= 2 && !holidayBetween(sched, service) && lead !== ref.rules.leadBands[1] && f('delivery') !== text.delivery.mail) flag('late-notice', 'issueDate');
      else if (past > 0) undecidable.push('lateness');
    }
  } else if (asked && issue && businessDaysAfter(asked, issue) > 3) undecidable.push('late on request');
  // 9. the stated self-pay discount on every line
  if (discount) {
    const p = Number(discount[1]);
    for (const j of lines) {
      const std = num(f(`lines[${j}].standardCharge`)); const exp = num(f(`lines[${j}].expectedCharge`));
      if (std !== null && exp !== null && Math.abs(cents(exp) - cents(std) * (100 - p) / 100) > 0.5 + 1e-9) flag('self-pay-discount-not-applied', `lines[${j}]`);   // to the nearest cent
    }
  }
  // 10. the right to dispute the bill: the same patient and provider, the service date, an estimate with nothing
  // wrong, a lead of 3 or more, and a bill $400.00 or more over this provider's total
  if (bill && found.length === 0 && lead !== null && lead >= ref.rules.leadBands[0]) {
    const items = []; for (let j = 0; bill[`lineItems[${j}].charge`] !== undefined; j++) items.push(j);
    const same = bill.patientName === f('patientName') && bill.npi === f('provider.npi') && bill.taxId === f('provider.tin')
      && longIso(bill.dateOfService) === service && items.every((j) => iso(bill[`lineItems[${j}].date`]) === service);
    const total = num(f('provider.totalExpected'));
    if (same && total !== null && cents(items.reduce((s, j) => s + bill[`lineItems[${j}].charge`], 0)) - cents(total) >= ref.rules.disputeThreshold * 100) flag('bill-exceeds-estimate', 'provider.totalExpected');
  }
  return { found, undecidable };
}
