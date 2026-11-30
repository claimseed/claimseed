// ma-denial-checker.js — a reader of the integrated denial notice's printed elements alone (the answer key's
// `ma-denial.*` fields, a long text's parts joined) that applies seven rules of 42 CFR 422.568, 422.572, 422.582 to
// 422.592 and the instructions of form CMS-10003-NDMCP (numbered below) as a careful reviewer would. The form's own
// text and the plan's sentences (data/ma-denial/stock-content.json) are read as data. It never reports font, the
// plan's name and numbers, the help line as CMS prints it, the header's optional fields, the fast-appeal section on a
// payment notice or the Medicaid text the form leaves out. The decidability test runs it over every scenario: it must
// find exactly the planted errors, no decoy, and nothing on a clean notice.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const squash = (s) => String(s).replace(/\s+/g, ' ').trim();
// a stock sentence as a pattern: each {placeholder} captures what the page prints there
const pattern = (t) => new RegExp(`^${String(t).split(/\{[A-Za-z]+\}/).map(esc).join('(.+?)')}$`);
const iso = (mdy) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mdy || ''); return m ? `${m[3]}-${m[1]}-${m[2]}` : null; };
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
// the form's sentence with its inserts filled ('' leaves the insert out), as a reader would expect it printed
const form = (t, vars) => squash(String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => vars[k] ?? '')).replace(/ ([,.:;?])/g, '$1');

/** fields: the notice's key fields; text: data/ma-denial/stock-content.json. Returns [{ kind, fieldRef }]. */
export function checkMaDenialNotice(fields, text) {
  const C = text.cms['cms-10003-ndmcp']; const S = text.cmsShort['cms-10003-ndmcp']; const rf = text.requestFacts;
  const f = (k) => {
    if (fields[`ma-denial.${k}`] !== undefined) return fields[`ma-denial.${k}`];
    const parts = Object.keys(fields).filter((x) => x.startsWith(`ma-denial.${k}[`)).sort((a, b) => Number(a.match(/\[(\d+)\]$/)[1]) - Number(b.match(/\[(\d+)\]$/)[1]));
    return parts.length ? parts.map((x) => fields[x]).join(' ') : null;
  };
  const out = []; const flag = (kind, k) => out.push({ kind, fieldRef: `ma-denial.${k}` });
  const payment = f('title') !== C.title;
  const [, drugWords] = C.items.split(' or '); const one = C.itemSingular.split(' or ');
  const intro = (f('decision') || '').split('\n')[1] || '';
  const drug = intro.includes(` ${drugWords} listed below`);
  const stopped = /^We’ve (stopped|reduced|suspended) /.test(intro);

  // 1. the time to ask for an appeal: 65 calendar days from the notice date, or more
  const w = /within (\d+) calendar days of the date of this notice/.exec(f('appealWindow') || '');
  if (w && Number(w[1]) < 65) flag('wrong-appeal-deadline', 'appealWindow');
  // 2. the form's sections: the footer on the pages, the help block, and no State Fair Hearing for Medicare only
  if (f('footer') === null) flag('altered-standard-form', 'footer');
  if (f('getHelp') === null) flag('altered-standard-form', 'getHelp');
  if (f('stateFairHearing') !== null) flag('altered-standard-form', 'stateFairHearing');
  // 3. the plan's decision time on a standard appeal: 30 days for a service or item, 7 for a Part B drug
  const t = /we’ll give you a written decision within (\d+) days after we get your appeal/.exec(f('standardAppealTime') || '');
  if (t && Number(t[1]) !== (drug ? 7 : 30)) flag('wrong-appeal-deadline', 'standardAppealTime');
  // 4. what happens next is the form's sentence (the plan sends the case on itself); a plan's own note may not offer a
  // fast appeal on a request for payment or send the enrollee to an external review
  const next = f('whatHappensNext');
  if (next !== null) {
    const fixed = ['', S.paymentOf].flatMap((p) => one.map((i) => squash(`${C.nextHeading} ${form(C.nextText, { paymentOf: p, item: i })}`)));
    if (!fixed.includes(squash(next))) flag('misstated-rights', 'whatHappensNext');
  }
  const note = f('planAppealNote');
  if (note !== null && ((payment && /fast appeal/i.test(note) && !/can’t ask for a fast appeal/i.test(note)) || /external review/i.test(note))) flag('misstated-rights', 'planAppealNote');
  // 5. the reason names the coverage rule or Evidence of Coverage section, or says what information is needed
  const reason = f('reason');
  if (reason !== null && !/Evidence of Coverage, Chapter \d+/.test(reason) && f('informationNeeded') === null) flag('missing-clinical-rationale', 'reason');
  // 6. a stop or reduction says when it takes effect
  if (stopped && !/\d{2}\/\d{2}\/\d{4}/.test(f('effectiveDate') || '')) flag('missing-required-section', 'effectiveDate');
  // 7. the decision in time, counted from the day after the printed receipt
  const r = pattern(rf.received).exec(f('requestReceived') || ''); const notice = iso(f('date'));
  if (r && notice) {
    const took = days(iso(r[1]), notice); const type = f('requestType');
    const x = pattern(rf.extension).exec(f('extension') || ''); const extDay = x ? days(iso(r[1]), iso(x[1])) : null;
    let limit = null;
    if (type === rf.paymentRequest) limit = 60;
    else if (type === rf.expeditedDrug) limit = 1 + 3;
    else if (type === rf.expeditedService) limit = (x ? 17 : 3) + 3;
    else if ([rf.standardService, rf.standardItem].includes(type)) {
      const pa = f('priorAuthorization') === rf.priorAuthorization; const base = pa ? 7 : 14;
      limit = x && extDay !== null && extDay <= base ? base + 14 : base;
    }
    if (limit !== null && took > limit) flag('late-notice', 'date');
  }
  return out;
}
