// ma-denial.js — the Medicare Advantage integrated denial notice (type ma-denial): form CMS-10003-NDMCP from the HMO
// EOB's fictional plan to an enrollee with Medicare only. Three kinds: payment (always with the HMO EOB of the same
// claim, whose out-of-network line the notice denies), service (a standard request with or without prior
// authorization, an expedited request for a service or a Part B drug) and reduction (the stop of an approved course of
// physician-office injections or of a DME rental). The form's fixed text is CMS's own (the stock's
// cms.cms-10003-ndmcp group, held to the snapshot); the plan fills only its inserts and adds its name and numbers. The
// scenario names the items by id (M-1, DM2 and so on, as docs/error-taxonomy.md describes their kinds); each item
// changes one printed element and is keyed where the notice prints it.
// Keys starting with "_" are not printed.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeRng, intBetween, pickOne } from './rng.js';
import { makePlace, makeBeneficiary } from './entities.js';
import { addDays, daysBetween } from './dates.js';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');
export const MA_DENIAL_TYPE = 'ma-denial';
export const TEXT = JSON.parse(fs.readFileSync(path.join(DATA, MA_DENIAL_TYPE, 'stock-content.json'), 'utf-8'));
const ITEMS = JSON.parse(fs.readFileSync(path.join(DATA, MA_DENIAL_TYPE, 'items.json'), 'utf-8'));
export const CMS = TEXT.cms['cms-10003-ndmcp']; export const SHORT = TEXT.cmsShort['cms-10003-ndmcp'];
// the plan: the HMO EOB's payer
export const PLAN = JSON.parse(fs.readFileSync(path.join(DATA, 'hmo-eob', 'stock-content.json'), 'utf-8')).payer;

const fail = (what) => Object.assign(new Error(`ma-denial: ${what}`), { code: 'SCENARIO' });
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fill = (t, vars) => String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
const mdy = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}`; };
// A piece of the form with its inserts filled: every placeholder takes its value ('' for an insert the notice leaves
// empty, such as {provider}), then the space an empty insert leaves before a comma, stop, colon or question mark goes.
export function formText(t, vars) {
  return String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => { if (!own(vars, k)) throw fail(`no value for ${k}`); return String(vars[k]); })
    .replace(/\s+/g, ' ').replace(/ ([,.:;?])/g, '$1').trim();
}

export const KINDS = ['payment', 'service', 'reduction'];
export const SEVERITY = { 'missing-required-section': 'medium', 'wrong-appeal-deadline': 'high', 'misstated-rights': 'high', 'late-notice': 'medium',
  'missing-clinical-rationale': 'medium', 'altered-standard-form': 'low' };
// the form's own choices, from its inserts: the terms, the two kinds of item, the standard appeal times
const TERMS = CMS.terms.split(', '); const ITEMS_PLURAL = CMS.items.split(' or '); const ITEM_ONE = CMS.itemSingular.split(' or ');
const TIMEFRAMES = CMS.timeframes.split(': ')[1].split(', ');
const [, ARTICLE] = /\} (\S+) \{item\}/.exec(CMS.nextText);   // the form's "a" before the item in "What happens next?"
// The reduction courses: a physician-office injection course and a DME rental only (never inpatient, SNF, home
// health, CORF, hospice or outpatient rehabilitation care, which take other notices).
export const REDUCTION_COURSES = Object.keys(TEXT.reductions);

// Which notices an item may sit on.
const service = (c) => c.kind === 'service';
const standardPa = (c) => service(c) && !c.expedited && c.pa === true;
const ERRORS = {
  'M-1': { kind: 'wrong-appeal-deadline', field: 'appealWindow', host: () => true, apply: (k) => { k.window = 'short'; } },
  'M-2': { kind: 'altered-standard-form', field: 'footer', host: service, settled: 'form-instructions', apply: (k) => k.omit.add('footer') },
  'M-3': { kind: 'altered-standard-form', field: 'getHelp', host: service, apply: (k) => k.omit.add('getHelp') },
  'M-4': { kind: 'wrong-appeal-deadline', field: 'standardAppealTime', host: service, args: ['days'],
    check: (a, c) => a.days === undefined || (c.drug ? a.days === 30 : [14, 60].includes(a.days)),
    apply: (k, a, c) => { k.appealDays = a.days ?? (c.drug ? 30 : 14); } },
  'M-5': { kind: 'misstated-rights', field: 'planAppealNote', host: (c) => c.kind === 'payment', apply: (k) => { k.note = 'fastPayment'; } },
  'M-6': { kind: 'misstated-rights', field: 'whatHappensNext', host: () => true, apply: (k) => { k.next = 'fileYourself'; } },
  'M-7': { kind: 'late-notice', field: 'date', related: 'requestReceived', host: (c) => standardPa(c) && !c.drug, apply: (k) => { k.late = true; } },
  'M-8': { kind: 'late-notice', field: 'date', related: 'requestReceived', host: (c) => service(c) && c.expedited && c.drug, apply: (k) => { k.late = true; } },
  'M-9': { kind: 'missing-clinical-rationale', field: 'reason', related: 'informationNeeded', host: (c) => c.kind !== 'payment', settled: 'form-instructions', apply: (k) => { k.bare = true; } },
  'M-13': { kind: 'altered-standard-form', field: 'stateFairHearing', host: (c) => c.kind !== 'payment', settled: 'form-instructions', apply: (k) => { k.fairHearing = true; } },
  'M-14': { kind: 'missing-required-section', field: 'effectiveDate', host: (c) => c.kind === 'reduction', settled: 'form-instructions', apply: (k) => k.omit.add('effectiveDate') },
  'M-18': { kind: 'misstated-rights', field: 'planAppealNote', host: () => true, apply: (k) => { k.note = 'externalReview'; } },
};
const DECOYS = {
  DM1: { kind: 'standard-day-14-no-pa', field: 'date', related: 'requestReceived', host: (c) => service(c) && !c.expedited && c.pa === false, apply: (k) => { k.day14 = true; } },
  DM2: { kind: 'pa-extension-day-21', field: 'date', related: 'requestReceived', host: standardPa, apply: (k) => { k.extension = true; } },
};
// standing decoys: their facts hold on every notice of their kind (not where an error replaces the fact)
const STANDING = {
  DM4: { kind: 'sixty-five-day-window', field: 'appealWindow', on: (c, k) => k.window === 'form' },
  DM7a: { kind: 'plan-branding', field: 'planName', on: () => true },
  DM7b: { kind: 'medicaid-text-deleted', field: 'stateFairHearing', settled: 'form-instructions', on: (c, k) => !k.fairHearing },
  DM11: { kind: 'cms-help-line-as-printed', field: 'getHelp', on: (c, k) => !k.omit.has('getHelp') },
  DM3: { kind: 'optional-header-fields', field: 'dateOfService', related: 'provider', settled: 'form-instructions', on: (c) => c.kind === 'payment' },
  FA: { kind: 'fast-appeal-section-on-payment', field: 'fastAppeal', related: 'noFastPaymentAppeal', on: (c) => c.kind === 'payment' },
};
// pairs never put on one notice beyond the location rule (M-13's condition is a reason that cites a rule, which M-9
// takes away)
const NEVER_TOGETHER = [['M-7', 'DM2'], ['M-5', 'M-18'], ['M-13', 'M-9']];

// The scenario's own facts, checked before anything is drawn.
export function checkMaDenialScenario(sc) {
  if (!KINDS.includes(sc.kind)) throw fail('unknown kind');
  const svc = sc.kind === 'service';
  if (svc) {
    if (typeof sc.expedited !== 'boolean') throw fail('expedited');
    // the plan's request sentences: standard service or item, expedited service or Part B drug
    if (!(sc.expedited ? ['service', 'part-b-drug'] : ['service', 'item']).includes(sc.request)) throw fail('request');
    if (sc.expedited ? sc.priorAuthorization !== undefined : typeof sc.priorAuthorization !== 'boolean') throw fail('prior authorization');
  } else if (sc.request !== undefined || sc.expedited !== undefined || sc.priorAuthorization !== undefined) throw fail('request facts are for a service notice');
  const roles = sc.companions || [];
  if (sc.kind === 'payment' ? !(roles.length === 1 && roles[0] === 'eob') : roles.length) throw fail('companions');
  const ctx = { kind: sc.kind, request: svc ? sc.request : null, expedited: svc && sc.expedited, pa: svc && !sc.expedited ? sc.priorAuthorization : null, drug: svc && sc.request === 'part-b-drug' };
  const list = (xs, table, what) => {
    if (xs !== undefined && !Array.isArray(xs)) throw fail(what);
    return (xs || []).map((m) => {
      if (!m || typeof m !== 'object' || !own(table, m.op) || Object.keys(m).some((x) => !['op', 'args'].includes(x))) throw fail(`unknown ${what}`);
      const it = table[m.op]; const args = m.args ?? {};
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some((x) => !(it.args || []).includes(x))) throw fail(`${m.op} args`);
      if (it.check && !it.check(args, ctx)) throw fail(`${m.op} args`);
      if (!it.host(ctx)) throw fail(`${m.op} is not on this kind of notice`);
      return { id: m.op, it, args };
    });
  };
  const errors = list(sc.mutations, ERRORS, 'mutation'); const decoys = list(sc.decoys, DECOYS, 'decoy');
  const ids = [...errors, ...decoys].map((x) => x.id);
  if (new Set(ids).size !== ids.length) throw fail('an item named twice');
  for (const [x, y] of NEVER_TOGETHER) if (ids.includes(x) && ids.includes(y)) throw fail(`${x} and ${y} on one notice`);
  return { ctx, errors, decoys };
}

/**
 * generateMaDenial({ scenario, sc, seed, eob }) -> { data, errors, decoys, notice, beneficiary, provider }
 * eob: on a payment notice, the companion HMO EOB as partBDocument built it ({ data, groundTruth, context }): the
 * notice's enrollee, member number and denied line are its own.
 */
export function generateMaDenial({ scenario, sc, seed, eob = null }) {
  const { ctx, errors: errs, decoys: decs } = checkMaDenialScenario(sc);
  if ((ctx.kind === 'payment') !== !!eob) throw fail('a payment notice has its EOB, and only it');
  const rng = makeRng(seed, MA_DENIAL_TYPE, scenario);
  // the knobs every item turns; the defaults are the clean notice
  const k = { omit: new Set(), window: 'form', appealDays: null, note: null, next: 'form', late: false, bare: false, fairHearing: false, day14: false, extension: false };
  for (const e of errs) e.it.apply(k, e.args, ctx);
  for (const d of decs) d.it.apply(k, d.args, ctx);

  // what the notice is about
  let beneficiary; let about;
  if (ctx.kind === 'payment') {
    beneficiary = eob.context.beneficiary;
    const c = eob.data.claims[0]; const key = eob.groundTruth.claims[0];
    if (!key.lines[0] || key.lines[0].approved || !c.lineItems[0]) throw fail('no denied line on the EOB');
    about = { line: fill(TEXT.payment.line, { service: c.lineItems[0].description, dateOfService: mdy(key.dateOfService), provider: key.provider }), why: TEXT.payment.why, needed: TEXT.payment.needed,
      dateOfService: key.dateOfService, provider: key.provider, eobDate: eob.context.dateOfNotice, periodEnd: eob.period.end };
  } else {
    beneficiary = makeBeneficiary(rng, makePlace(rng));
    if (ctx.kind === 'service') {
      const r = pickOne(rng, TEXT.requests[ctx.request === 'part-b-drug' ? 'partBDrug' : ctx.request]);
      about = { line: r.text, why: r.why, needed: r.needed };
    } else {
      const course = TEXT.reductions[pickOne(rng, REDUCTION_COURSES)];
      about = { line: course.course, why: course.why, needed: course.needed, change: course.change };
    }
  }
  const dates = noticeDates(rng, ctx, k, about);

  // the notice's printed elements, each as its lines with the role each line plays on the page (heading, paragraph,
  // bullet, line); an element left out is null
  const pay = ctx.kind === 'payment'; const term = ctx.kind === 'reduction' ? TERMS.find((t) => t === 'stopped') : TERMS.find((t) => t === 'denied');
  const what = ctx.drug ? ITEMS_PLURAL[1] : ITEMS_PLURAL[0]; const one = ctx.drug ? ITEM_ONE[1] : ITEM_ONE[0];
  const paymentOf = pay ? SHORT.paymentOf : ''; const plan = PLAN.planName; const c = TEXT.contacts;
  const rf = TEXT.requestFacts;
  const L = {
    title: [['title', pay ? CMS.title.replace('Denial of Medical Coverage', CMS.paymentWords) : CMS.title]],
    date: [['v', mdy(dates.notice)]],
    enrolleeName: [['v', beneficiary.name]],
    memberNumber: [['v', beneficiary.memberId]],
    planName: TEXT.planBlock.map((t, i) => [i ? 'l' : 'plan', fill(t, { planName: plan, phone: PLAN.phone, tty: PLAN.tty, hours: PLAN.hours })]),
    dateOfService: null, provider: null,
    decision: [['h2', formText(CMS.coverageHeading, { coverageTerm: TERMS.find((t) => t === 'denied') })], ['p', formText(CMS.decisionIntro, { term, paymentOf, what, provider: '' })], ['b', about.line]],
    effectiveDate: ctx.kind === 'reduction' ? [['p', fill(about.change, { effectiveDate: mdy(dates.effective) })]] : null,
    reason: [['h2', formText(CMS.whyHeading, { term })], ['p', formText(CMS.whyIntro, { term, paymentOf, what, rationale: '' })], ['p', k.bare ? TEXT.bareWhy : about.why]],
    informationNeeded: k.bare ? null : [['p', about.needed]],
    requestType: ctx.kind === 'reduction' ? null : [['p', pay ? rf.paymentRequest : ctx.expedited ? (ctx.drug ? rf.expeditedDrug : rf.expeditedService) : (ctx.request === 'item' ? rf.standardItem : rf.standardService)]],
    requestReceived: ctx.kind === 'reduction' ? null : [['p', fill(rf.received, { date: mdy(dates.received) })]],
    priorAuthorization: ctx.pa === null ? null : [['p', ctx.pa ? rf.priorAuthorization : rf.noPriorAuthorization]],
    extension: k.extension ? [['p', fill(rf.extension, { date: mdy(dates.extension), ground: pickOne(rng, rf.extensionGrounds) })]] : null,
    planAppealNote: k.note ? [['p', TEXT.planNotes[k.note]]] : null,
    doctorCopy: [['p', formText(CMS.doctorCopy, { provider: '' })]],
    appealWindow: [['h2', CMS.appealHeading], ['p', fill(k.window === 'short' ? TEXT.errorVariants.appealWindow60 : CMS.appealWindow, { planName: plan })], ['p', fill(CMS.appealSee, { planName: plan })]],
    continuingServices: null,
    representative: [['h3', CMS.repHeading], ['p', formText(CMS.repText, { provider: '', numbers: PLAN.phone, number: PLAN.tty })]],
    standardAppealTime: [['h2', CMS.rightsHeading], ['h3', fill(CMS.twoKinds, { planName: plan })], ['h4', SHORT.standardAppeal],
      ['b', [formText(CMS.serviceTime, { timeframe: k.appealDays ? TIMEFRAMES[0].replace(/^\d+/, String(k.appealDays)) : TIMEFRAMES[ctx.drug ? 1 : 0] }), CMS.afterAppeal, ...(ctx.drug ? [] : [CMS.serviceExtension])].join(' ')]],
    paymentAppealTime: [['b', formText(CMS.paymentTime, { item: one })]],
    noFastPaymentAppeal: [['bc', formText(CMS.noFastPayment, { item: one })]],
    fastAppeal: [['h4', CMS.fastHeading], ['b', `${CMS.fast1a} ${formText(CMS.fast1b, { provider: '' })}`], ['b', formText(CMS.fast2, { provider: '' })]],
    howToAppeal: [['h3', fill(CMS.howHeading, { planName: plan })], ['p', formText(CMS.step1, { provider: '', written: '' })],
      ...[SHORT.yourName, SHORT.address, CMS.step1Plan, CMS.step1Reasons, CMS.step1Whether, formText(CMS.step1Evidence, { item: one })].map((t) => ['b', t]),
      ['p', CMS.missed], ['p', CMS.step1Records], ['p', CMS.step2],
      ['k', CMS.forStandard], ...c.mail.map((t) => ['l', t]), ['l', `${SHORT.phone} ${c.phone}`], ['l', `${SHORT.fax} ${c.fax}`],
      ['k', CMS.carrierLabel], ...c.carrier.map((t) => ['l', t]), ['l', `${CMS.ttyLabel} ${c.tty}`], ['l', `${SHORT.online} ${c.online}`], ['p', CMS.phoneConfirm],
      ['k', CMS.forFast], ['l', `${SHORT.phone} ${c.phone}`], ['l', `${SHORT.fax} ${c.fax}`], ['l', `${CMS.ttyLabel} ${c.tty}`], ['l', `${SHORT.online} ${c.online}`]],
    whatHappensNext: [['h3', CMS.nextHeading], ['p', k.next === 'fileYourself' ? fill(TEXT.errorVariants.fileYourself, { paymentOf: pay ? `${SHORT.paymentOf} ` : '', what: `${ARTICLE} ${one}` })
      : formText(CMS.nextText, { paymentOf, item: one })]],
    stateFairHearing: k.fairHearing ? [['h3', CMS.sfhHeading], ['p', fill(CMS.sfhText, { planName: plan })], ['p', CMS.sfhStep1]] : null,
    copySentTo: null,
    getHelp: [['h3', CMS.helpHeading], ['b', `${fill(SHORT.helpPlan, { planName: plan })} ${PLAN.phone}`], ['b', `${CMS.helpTty} ${PLAN.tty}`], ['b', fill(SHORT.helpHours, { hours: PLAN.hours, website: PLAN.website })],
      ['b', CMS.helpMedicare], ['b', CMS.helpRights], ['b', CMS.helpElder], ['b', CMS.helpShip]],
    otherFormat: [['h3', CMS.formatHeading], ['p', CMS.formatText], ['h4', CMS.praHeading], ['small', CMS.praText]],
    footer: [['foot', CMS.footerForm], ['foot', CMS.footerOmb]],
  };
  for (const x of k.omit) L[x] = null;
  const f = Object.fromEntries(Object.entries(L).map(([x, v]) => [x, v === null ? null : v.map(([, t]) => t).join('\n')]));
  const roles = Object.fromEntries(Object.entries(L).filter(([, v]) => v !== null).map(([x, v]) => [x, v.map(([r]) => r)]));

  // the key's entries, where the notice prints them
  const ns = (x) => `${MA_DENIAL_TYPE}.${x}`;
  const entry = (id, it) => {
    const out = { kind: it.kind, fieldRef: ns(it.field), lineRef: null, settled: it.settled || 'regulation', rule: ITEMS.rules[id] };
    if (!out.rule) throw fail(`no rule for ${id}`);
    if (it.related) out.relatedFieldRef = ns(it.related);
    return out;
  };
  const errors = errs.map((e) => ({ ...entry(e.id, e.it), severity: SEVERITY[e.it.kind] }));
  const decoys = [...decs.map((x) => entry(x.id, x.it)), ...Object.entries(STANDING).filter(([, s]) => s.on(ctx, k)).map(([id, s]) => entry(id, s))]
    .map((x, i) => ({ id: `decoy-${i + 1}`, ...x }));
  locationProblems(errors, decoys);

  const data = { notice: f, planName: plan, _roles: roles, _kind: ctx.kind };
  const notice = { kind: ctx.kind, request: ctx.request, expedited: ctx.expedited, priorAuthorization: ctx.pa, medicareOnly: true, plan };
  return { data, errors, decoys, notice, beneficiary, provider: pay ? about.provider : null };
}

// No two entries at one element, and no decoy at (or relating to) an element an error sits at or relates to.
function locationProblems(errors, decoys) {
  const locs = (x) => [x.fieldRef, x.relatedFieldRef].filter(Boolean);
  const all = [...errors, ...decoys].map((x) => x.fieldRef);
  if (new Set(all).size !== all.length) throw fail('two items at one element');
  const errLocs = new Set(errors.flatMap(locs));
  if (decoys.some((d) => locs(d).some((l) => errLocs.has(l)))) throw fail('a decoy at an error\'s element');
}

// Dates (2026; day one is the day after receipt). Payment: received 3 to 14 days after the denied service and within
// the month the EOB covers (the claim it processed), the notice 0 to 3 days after the EOB's. Standard with prior authorization: 2 to 7 days (M-7: 22 to
// 28; DM2: day 21, the extension noticed on day 5 to 7); without: 2 to 13 (DM1: day 14). Expedited service: 0 to 3
// days; expedited Part B drug: 0 or 1 (M-8: 5 to 8). Reduction: the notice, and the stop 10 to 20 days after it.
function noticeDates(rng, ctx, k, about) {
  const START = '2026-01-05';
  if (ctx.kind === 'payment') {
    const room = Math.min(14, daysBetween(about.dateOfService, about.periodEnd));
    if (room < 3 || about.periodEnd >= about.eobDate) throw fail('the service is too late in the EOB\'s month');
    return { received: addDays(about.dateOfService, intBetween(rng, 3, room)), notice: addDays(about.eobDate, intBetween(rng, 0, 3)) };
  }
  if (ctx.kind === 'reduction') { const notice = addDays(START, intBetween(rng, 20, 320)); return { notice, effective: addDays(notice, intBetween(rng, 10, 20)) }; }
  const received = addDays(START, intBetween(rng, 0, 300));
  let took;
  if (ctx.expedited) took = ctx.drug ? (k.late ? intBetween(rng, 5, 8) : intBetween(rng, 0, 1)) : intBetween(rng, 0, 3);
  else if (ctx.pa) took = k.late ? intBetween(rng, 22, 28) : k.extension ? 21 : intBetween(rng, 2, 7);
  else took = k.day14 ? 14 : intBetween(rng, 2, 13);
  return { received, notice: addDays(received, took), extension: k.extension ? addDays(received, intBetween(rng, 5, 7)) : null };
}
