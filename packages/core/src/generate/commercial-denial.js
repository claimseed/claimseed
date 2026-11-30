// commercial-denial.js — the ERISA denial letter (type commercial-denial): a notice of adverse benefit determination
// from a fictional self-funded, single-employer, non-grandfathered plan, signed by its claims administrator (one of the
// commercial EOB's two insurers). Three kinds: post-service (always with the commercial EOB of the same claim),
// pre-service and final (after an internal appeal). Every kind draws its parties and claim through the commercial
// EOB's engine (generateCommercial), so names, plan, member and provider are drawn as the EOB draws them; a
// post-service letter's EOB is that same claim's clean EOB, rendered beside it. The scenario names the items by id
// (E1, DE3 and so on, as docs/error-taxonomy.md describes their kinds); each item changes one printed element and is
// keyed where the letter prints it.
// Keys starting with "_" are not printed.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeRng, intBetween, pickOne } from './rng.js';
import { generateCommercial, INSURER_IDS, INSURERS, printedFields, PLAN_SECTION } from './commercial-eob.js';
import { SERVICES } from './commercial/adjudicate.js';
import { addDays, daysBetween, isBusinessDay } from './dates.js';
import { FACILITY_PARTS, PROVIDER_LAST } from './lexicon.js';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');
export const DENIAL_TYPE = 'commercial-denial';
export const TEXT = JSON.parse(fs.readFileSync(path.join(DATA, DENIAL_TYPE, 'stock-content.json'), 'utf-8'));
const ITEMS = JSON.parse(fs.readFileSync(path.join(DATA, DENIAL_TYPE, 'items.json'), 'utf-8'));
// the EOB's own sentences the letter prints unchanged, so a letter and its EOB agree word for word
export const EOB_TEXT = JSON.parse(fs.readFileSync(path.join(DATA, 'commercial-eob', 'stock-content.json'), 'utf-8'));
const ADR = TEXT.cms['ecfr-29cfr2560-503-1-j5iii'].adrStatement;

const fail = (what) => Object.assign(new Error(`commercial-denial: ${what}`), { code: 'SCENARIO' });
const fill = (t, vars) => String(t).replace(/\{([A-Za-z]+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
const mdy = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}`; };
const money = (x) => `$${(Math.round(x * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export const KINDS = ['post-service', 'pre-service', 'final'];
const POST_BASES = ['PI', 'PO', 'VL']; const MN = 'medical-necessity';
// the plan document's sections a reason cites (the EOB's own for PI, PO and VL)
const SECTION = { PI: PLAN_SECTION['prior-authorization'], PO: PLAN_SECTION['prior-authorization'], VL: PLAN_SECTION['visit-limit'], [MN]: '5.2' };
// the facts each knob defaults to (29 CFR 2560.503-1 (h)(3)(i), (i)(2); 2590.715-2719(d))
const APPEAL_DAYS = 180; const DECISION = { 'post-service': { 1: 60, 2: 30 }, 'pre-service': { 1: 30, 2: 15 } };
const EXPEDITED_HOURS = 72; const FEE = 25;
export const SEVERITY = { 'missing-required-section': 'medium', 'wrong-appeal-deadline': 'high', 'misstated-rights': 'high', 'late-notice': 'medium',
  'missing-clinical-rationale': 'medium', 'notice-vs-eob-mismatch': 'medium' };

// Which letters an item may sit on: the letter's kind, the type of claim it concerns and its basis.
const initial = (c) => c.kind !== 'final';
const standalone = (c) => c.kind !== 'post-service';
const finalOf = (t) => (c) => c.kind === 'final' && c.claimType === t;
const onMn = (c) => c.basis === MN;
const pre = (c) => c.kind === 'pre-service';
// The table's errors: kind, field (or the field an arg names), the hosts, related fields, the rule's key, and what the
// item changes on the letter (the knobs below).
const ERRORS = {
  E1: { kind: 'wrong-appeal-deadline', field: 'appealWindow', host: initial, args: ['days', 'from'],
    check: (a) => a.from === 'service' ? a.days === undefined : a.days === undefined || (Number.isInteger(a.days) && a.days >= 1 && a.days < APPEAL_DAYS),
    apply: (k, a) => { if (a.from === 'service') { k.appealFrom = 'service'; k.appealDays = APPEAL_DAYS; } else k.appealDays = a.days ?? 60; } },
  E2: { kind: 'missing-required-section', field: 'appealWindow', host: pre, note: 'E2', apply: (k) => k.omit.add('appealWindow') },
  E3: { kind: 'missing-required-section', field: 'rightToSue', host: standalone, rule: (c) => (initial(c) ? 'E3initial' : 'E3final'), note: 'E3', apply: (k) => k.omit.add('rightToSue') },
  E4: { kind: 'missing-required-section', fieldArg: ['dateOfService', 'provider', 'claimAmount'], host: finalOf('post-service'), apply: (k, a) => k.omit.add(a.field) },
  E5: { kind: 'missing-required-section', field: 'codesOnRequest', host: standalone, apply: (k) => k.omit.add('codesOnRequest') },
  E6a: { kind: 'missing-required-section', field: 'denialCodeMeaning', host: standalone, rule: () => 'E6', apply: (k) => k.omit.add('denialCodeMeaning') },
  E6b: { kind: 'missing-required-section', field: 'denialCode', host: finalOf('post-service'), rule: () => 'E6', apply: (k) => { k.omit.add('denialCode'); k.omit.add('denialCodeMeaning'); } },
  E7: { kind: 'missing-required-section', field: 'planProvision', host: standalone, rule: (c) => (initial(c) ? 'E7initial' : 'E7final'), apply: (k) => k.omit.add('planProvision') },
  E8: { kind: 'missing-clinical-rationale', field: 'clinicalRationale', host: (c) => standalone(c) && onMn(c), rule: (c) => (initial(c) ? 'E8initial' : 'E8final'), apply: (k) => { k.omit.add('clinicalRationale'); k.bareReason = true; } },
  E9a: { kind: 'missing-required-section', field: 'externalReview', host: (c) => onMn(c) && standalone(c), apply: (k) => { k.omit.add('externalReview'); k.reviewTimes = false; } },
  E9b: { kind: 'misstated-rights', field: 'externalReview', host: (c) => onMn(c) && standalone(c), apply: (k) => { k.review = 'notAvailable'; k.reviewTimes = false; } },
  E11a: { kind: 'missing-required-section', field: 'documentAccess', host: (c) => c.kind === 'final', apply: (k) => k.omit.add('documentAccess') },
  E11b: { kind: 'missing-required-section', field: 'decisionDiscussion', host: (c) => c.kind === 'final', apply: (k) => k.omit.add('decisionDiscussion') },
  E14: { kind: 'late-notice', field: 'date', related: 'received', host: pre, apply: (k) => { k.late = true; } },
  E15a: { kind: 'wrong-appeal-deadline', field: 'externalReviewDeadline', host: (c) => finalOf('pre-service')(c), apply: (k) => { k.deadlineDays = 60; } },
  E15b: { kind: 'wrong-appeal-deadline', field: 'expeditedExternalReviewTime', host: (c) => finalOf('pre-service')(c), apply: (k) => { k.expeditedDays = 45; } },
  E16: { kind: 'wrong-appeal-deadline', field: 'appealDecisionTime', related: 'appealLevels', host: initial, args: ['days'], rule: (c) => (c.kind === 'pre-service' ? 'E16pre' : 'E16post'),
    check: (a, c) => a.days === undefined || (Number.isInteger(a.days) && a.days > DECISION[c.kind][c.levels] && a.days <= 365),
    apply: (k, a, c) => { k.decisionDays = a.days ?? (c.kind === 'pre-service' ? 45 : 90); } },
  E17a: { kind: 'misstated-rights', field: 'voluntaryAppeal', host: (c) => c.kind === 'final' && c.voluntary, rule: () => 'E17a', apply: (k) => { k.fee = true; } },
  E17b: { kind: 'misstated-rights', field: 'appealLevels', host: () => true, apply: (k) => { k.levels = 3; } },
  E18: { kind: 'misstated-rights', field: 'codesOnRequest', host: () => true, apply: (k) => { k.codes = 'countsAsAppeal'; } },
  C16: { kind: 'missing-required-section', field: 'internalRule', related: 'reason', host: (c) => standalone(c) && onMn(c), rule: (c) => (initial(c) ? 'C16initial' : 'C16final'), apply: (k) => { k.internalRule = 'hedged'; } },
  X1: { kind: 'notice-vs-eob-mismatch', fieldArg: ['dateOfService', 'provider', 'claimAmount', 'denialCode'], host: (c) => c.kind === 'post-service', apply: (k, a) => { k.mismatch.push(a.field); } },
};
const DECOYS = {
  DE2: { kind: 'rule-relied-on-not-attached', field: 'internalRule', host: (c) => standalone(c) && onMn(c), rule: (c) => (initial(c) ? 'DE2initial' : 'DE2final'), apply: (k) => { k.internalRule = 'clean'; } },
  DE3: { kind: 'noticed-extension', field: 'date', related: 'received', host: (c) => c.kind === 'post-service' && c.receivedWindow === 'extended', apply: (k) => { k.extension = true; } },
  DE4: { kind: 'fifth-month-deadline', field: 'externalReviewDeadline', host: (c) => finalOf('pre-service')(c) && c.noticeDate === '2026-10-30', apply: (k) => { k.dated = true; } },
  DE7: { kind: 'two-level-appeal-split', field: 'appealDecisionTime', related: 'appealLevels', host: (c) => c.kind === 'post-service' && c.levels === 2, apply: () => {} },
  DE13: { kind: 'appeal-window-over-minimum', field: 'appealWindow', host: pre, apply: (k) => { k.appealDays = 270; } },
  DE14: { kind: 'voluntary-third-level', field: 'voluntaryAppeal', related: 'appealLevels', host: (c) => c.kind === 'final' && c.voluntary && c.levels === 2, apply: () => {} },
};
// standing decoys: their facts hold on every letter of their kind (DE1 not where E5 removes the codes statement)
const STANDING = {
  DE1: { kind: 'codes-on-request-only', field: 'diagnosisAndTreatmentCodes', on: (c, k) => !k.omit.has('codesOnRequest') },
  DE12: { kind: 'ebsa-not-state', field: 'consumerAssistance', on: () => true, settled: 'model' },
  DE11: { kind: 'no-amount-pre-service', field: 'claimAmount', on: (c) => c.claimType === 'pre-service' },
};
// Pairs never put on one letter beyond the location rule (a decoy whose fact an error changes, or two statements of one
// process that contradict each other).
const NEVER_TOGETHER = [['E8', 'E6a'], ['C16', 'E6a'], ['DE2', 'E6a'], ['DE2', 'E8'], ['E9a', 'E15a'], ['E9a', 'E15b'], ['E9a', 'DE4'], ['E9b', 'E15a'], ['E9b', 'E15b'], ['E9b', 'DE4'], ['E17b', 'E16'], ['E17b', 'DE7'], ['DE2', 'C16']];

// The scenario's own facts, checked before anything is drawn.
export function checkDenialScenario(sc) {
  if (!KINDS.includes(sc.kind)) throw fail('unknown kind');
  const claimType = sc.kind === 'final' ? sc.claimType : sc.kind;
  if (sc.kind === 'final' ? !['post-service', 'pre-service'].includes(sc.claimType) : sc.claimType !== undefined) throw fail('claim type');
  if (!(claimType === 'post-service' ? POST_BASES : [MN]).includes(sc.basis)) throw fail('basis not allowed for this kind');
  if (sc.kind === 'final' && claimType === 'post-service' && sc.basis === 'PI') throw fail('basis not allowed for this kind');
  const roles = sc.companions || [];
  if (sc.kind === 'post-service' ? !(roles.length === 1 && roles[0] === 'eob') : roles.length) throw fail('companions');
  const a = sc.appeal ?? {};
  if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a).some((x) => !['levels', 'voluntary'].includes(x))) throw fail('appeal');
  if (a.levels !== undefined && ![1, 2].includes(a.levels)) throw fail('appeal levels');
  if (a.voluntary !== undefined && !(a.voluntary === true && sc.kind === 'final')) throw fail('voluntary appeal on a final notice only');
  if (sc.receivedWindow !== undefined && !(sc.receivedWindow === 'extended' && sc.kind === 'post-service')) throw fail('received window');
  if (sc.noticeDate !== undefined && !(sc.noticeDate === '2026-10-30' && sc.kind === 'final' && claimType === 'pre-service')) throw fail('notice date');
  const ctx = { kind: sc.kind, claimType, basis: sc.basis, levels: a.levels ?? 1, voluntary: !!a.voluntary, receivedWindow: sc.receivedWindow ?? null, noticeDate: sc.noticeDate ?? null };
  const list = (xs, table, what) => {
    if (xs !== undefined && !Array.isArray(xs)) throw fail(what);
    return (xs || []).map((m) => {
      if (!m || typeof m !== 'object' || !own(table, m.op) || Object.keys(m).some((x) => !['op', 'args'].includes(x))) throw fail(`unknown ${what}`);
      const it = table[m.op]; const args = m.args ?? {};
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw fail(`${m.op} args`);
      const allowed = [...(it.args || []), ...(it.fieldArg ? ['field'] : [])];
      if (Object.keys(args).some((x) => !allowed.includes(x))) throw fail(`${m.op} args`);
      if (it.fieldArg && !it.fieldArg.includes(args.field)) throw fail(`${m.op} field`);
      if (args.from !== undefined && !['receipt', 'service'].includes(args.from)) throw fail(`${m.op} from`);
      if (it.check && !it.check(args, ctx)) throw fail(`${m.op} args`);
      if (!it.host(ctx)) throw fail(`${m.op} is not on this kind of letter`);
      return { id: m.op, it, args };
    });
  };
  const errors = list(sc.mutations, ERRORS, 'mutation'); const decoys = list(sc.decoys, DECOYS, 'decoy');
  const ids = new Set([...errors, ...decoys].map((x) => x.id));
  // a fact the scenario sets that prints what a decoy is about keys that decoy, so no letter carries it unkeyed
  const needs = [[ctx.receivedWindow === 'extended', ['DE3']], [ctx.kind === 'post-service' && ctx.levels === 2, ['DE7']], [ctx.noticeDate !== null, ['DE4']],
    [ctx.voluntary, ['DE14', 'E17a']]];
  for (const [on, any] of needs) if (on && !any.some((x) => ids.has(x))) throw fail(`${any.join(' or ')} must be listed`);
  if (ctx.kind === 'pre-service' && ctx.levels === 2) throw fail('two levels on a pre-service letter');
  if (decoys.length !== new Set(decoys.map((d) => d.id)).size || errors.filter((e) => e.id !== 'X1').length !== new Set(errors.filter((e) => e.id !== 'X1').map((e) => e.id)).size) throw fail('an item named twice');
  for (const [x, y] of NEVER_TOGETHER) if (ids.has(x) && ids.has(y)) throw fail(`${x} and ${y} on one letter`);
  return { ctx, errors, decoys };
}

/**
 * generateCommercialDenial({ scenario, sc, seed }) -> { data, errors, decoys, notice, claim }
 * claim is the commercial engine's result for the letter's claim (generateCommercial); on a post-service letter it is
 * the EOB rendered beside the letter, and printed is its page's fields (the letter's correct values come from there).
 */
export function generateCommercialDenial({ scenario, sc, seed, companionRng }) {
  const { ctx, errors: errs, decoys: decs } = checkDenialScenario(sc);
  const rng = makeRng(seed, DENIAL_TYPE, scenario);
  const insurer = pickOne(makeRng(seed, DENIAL_TYPE, 'insurer'), INSURER_IDS);
  // the claim object: the EOB's engine, in a stream of its own; clean (no operation), one claim
  const post = ctx.claimType === 'post-service';
  const spec = !post ? { shape: 'surgery', priorAuthObtained: true } : ctx.basis === 'VL' ? 'acupuncture' : { shape: 'surgery', priorAuthObtained: false, facilityNetwork: ctx.basis === 'PO' ? 'out' : 'in' };
  const csc = { claims: [spec], ...(ctx.basis === 'VL' ? { visitsUsed: { acupuncture: 12 } } : {}), mutations: [], decoys: [] };
  const claim = generateCommercial({ scenario, sc: csc, seed, insurer, rng: companionRng, receiptDays: ctx.receivedWindow === 'extended' ? [31, 45] : [1, 30] });
  const printed = printedFields(claim.data);

  // the knobs every item turns; the defaults are the clean letter
  const k = { omit: new Set(), appealDays: APPEAL_DAYS, appealFrom: 'receipt', decisionDays: null, levels: ctx.levels, fee: false, codes: 'clean', review: null, reviewTimes: true,
    deadlineDays: null, expeditedDays: null, dated: false, internalRule: 'none', late: false, extension: false, mismatch: [], bareReason: false };
  for (const e of errs) e.it.apply(k, e.args, ctx);
  for (const d of decs) d.it.apply(k, d.args, ctx);

  // what the letter is about, from the claim object
  const ins = INSURERS.insurers.find((i) => i.id === insurer);
  const d = claim.data; const vars = { plan: d.plan.name, sponsor: d.plan.sponsor, insurer: ins.name, phone: d.plan.phone };
  let about;
  if (post) {
    const code = ctx.basis;
    const kAt = d.claims.findIndex((c) => c.lineItems.some((l) => l.remark === code)); if (kAt < 0) throw fail('no denied line');
    const c = d.claims[kAt]; const j = c.lineItems.findIndex((l) => l.remark === code); const line = c.lineItems[j];
    const enc = claim.adjudicated.claims[0];
    about = { claimNumber: c.claimNumber, dateOfService: claim.keyClaims[kAt].dateOfService, provider: c.provider.name, amount: c.totals.billed, code, meaning: EOB_TEXT.remarks.find((r) => r.code === code).meaning,
      service: `${line.service} (${line.code})`, reason: code === 'VL' ? TEXT.reasons.VL : TEXT.reasons.priorApproval, section: SECTION[code], received: enc.dates.received, decided: enc.dates.decided, at: { k: kAt, j } };
  } else {
    const mn = pickOne(rng, ['MN1', 'MN2']); const m = TEXT.medicalNecessity[mn];
    const surgeon = d.claims.find((c) => c.provider.specialty === 'orthopedic-surgery');
    about = { mn, claimNumber: null, provider: surgeon.provider.name, amount: null, code: m.code, meaning: m.meaning, service: `${TEXT.requestedService} (${SERVICES['knee-surgery-surgeon'].code})`,
      reason: m.reason, reasonCriteria: m.reasonCriteria, reasonBare: m.reasonBare, section: SECTION[MN], standard: m.standard, informationNeeded: m.informationNeeded, rationale: m.rationale, discussion: m.discussion };
  }
  const dates = letterDates(rng, ctx, k, about);

  // the letter's printed fields, in the page's words (null: not printed)
  const isFinal = ctx.kind === 'final';
  const decisionDays = k.decisionDays ?? DECISION[ctx.kind]?.[k.levels] ?? null;
  const reviewKind = k.review ?? (ctx.basis !== MN ? 'general' : isFinal ? 'availableFinal' : 'availableInitial');
  const f = {
    noticeKind: isFinal ? TEXT.title.final : TEXT.title.initial,
    claimType: TEXT.claimTypes[ctx.claimType],
    date: mdy(dates.notice), received: mdy(dates.received),
    extensionNotice: k.extension ? fill(TEXT.extension.notice, { date: mdy(dates.extension), circumstance: pickOne(rng, TEXT.extension.circumstances), expected: mdy(dates.expected) }) : null,
    claimant: d.patient.name, memberId: d.patient.memberId,
    plan: fill(TEXT.planText, vars), planStatus: TEXT.planStatus,
    claimNumber: about.claimNumber, dateOfService: mdy(post ? about.dateOfService : dates.planned), provider: about.provider,
    claimAmount: about.amount === null ? null : money(about.amount), service: about.service,
    denialCode: about.code, denialCodeMeaning: about.meaning,
    reason: k.internalRule !== 'none' ? about.reasonCriteria : k.bareReason ? about.reasonBare : about.reason,
    planStandard: about.standard ?? null,
    decisionDiscussion: isFinal ? (post ? TEXT.postDiscussion[ctx.basis] : about.discussion) : null,
    planProvision: fill(EOB_TEXT.denial.provisionText, { section: about.section }),
    informationNeeded: ctx.kind === 'pre-service' ? about.informationNeeded : null,
    internalRule: k.internalRule === 'none' ? null : TEXT.internalRule[k.internalRule],
    clinicalRationale: ctx.basis === MN ? (rng() < 0.5 ? about.rationale : TEXT.rationaleOnRequest) : null,
    diagnosisAndTreatmentCodes: null,
    codesOnRequest: TEXT.codes[k.codes],
    appealWindow: isFinal ? null : fill(k.appealFrom === 'service' ? TEXT.appealWindow.fromService : TEXT.appealWindow.fromReceipt, { days: k.appealDays }),
    appealProcedure: isFinal ? null : fill(TEXT.appealProcedure, vars),
    appealDecisionTime: isFinal || k.levels === 3 ? null : fill(k.levels === 2 ? TEXT.appealDecisionTime.twoLevels : TEXT.appealDecisionTime.oneLevel, { days: decisionDays }),
    appealLevels: TEXT.appealLevels[String(k.levels)],
    voluntaryAppeal: isFinal && ctx.voluntary ? (k.fee ? fill(TEXT.voluntaryAppeal.fee, { amount: money(FEE) }) : TEXT.voluntaryAppeal.clean) : null,
    externalReview: reviewKind === 'general' ? EOB_TEXT.appeal.externalReview : TEXT.externalReview[reviewKind],
    externalReviewDeadline: isFinal && ctx.basis === MN && k.reviewTimes ? (k.deadlineDays ? fill(TEXT.externalReviewDeadline.shorter, { days: k.deadlineDays })
      : k.dated ? `${TEXT.externalReviewDeadline.clean} ${fill(TEXT.externalReviewDeadline.dated, { noticeDate: mdy(dates.notice), date: mdy(fifthMonthDeadline(dates.notice)) })}` : TEXT.externalReviewDeadline.clean) : null,
    expeditedExternalReviewTime: isFinal && ctx.basis === MN && k.reviewTimes ? (k.expeditedDays ? fill(TEXT.expedited.days, { days: k.expeditedDays }) : fill(TEXT.expedited.hours, { hours: EXPEDITED_HOURS })) : null,
    rightToSue: isFinal ? TEXT.rightToSue.final : EOB_TEXT.appeal.civilAction,
    documentAccess: isFinal ? TEXT.documentAccess : null,
    adrStatement: isFinal ? ADR : null,
    consumerAssistance: [EOB_TEXT.appeal.helpIntro, EOB_TEXT.appeal.ebsa, fill(EOB_TEXT.appeal.memberServicesHelp, vars)].join('\n'),
  };
  for (const x of k.omit) f[x] = null;
  // a mismatch: the letter's value differs from the EOB's printed one for the same claim number (the EOB is right)
  const mismatchRefs = {};
  for (const field of k.mismatch) {
    const { k: kAt, j } = about.at;
    // another date of service, still before the claim was received
    if (field === 'dateOfService') { f.dateOfService = mdy(addDays(about.dateOfService, pickOne(rng, [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5].filter((n) => addDays(about.dateOfService, n) < about.received)))); mismatchRefs[field] = `claims[${kAt}].lineItems[${j}].date`; }
    if (field === 'provider') { f.provider = otherName(rng, about.provider); mismatchRefs[field] = `claims[${kAt}].provider`; }
    if (field === 'claimAmount') { f.claimAmount = money(about.amount + intBetween(rng, 10, 90)); mismatchRefs[field] = `claims[${kAt}].totals.billed`; }
    if (field === 'denialCode') {
      if (!['PI', 'PO'].includes(about.code)) throw fail('X1 denialCode needs PI or PO');
      // the letter stays consistent with itself (the other code with its meaning; the reason is the same for both); the
      // EOB differs at the code and at the meaning it prints, which the entry relates
      const other = about.code === 'PI' ? 'PO' : 'PI'; f.denialCode = other; f.denialCodeMeaning = EOB_TEXT.remarks.find((r) => r.code === other).meaning;
      mismatchRefs[field] = `claims[${kAt}].lineItems[${j}].remark`;
    }
  }

  // the key's entries, where the letter prints them
  const ns = (x) => `${DENIAL_TYPE}.${x}`;
  const entry = (id, it, field, c) => {
    const ruleKey = it.rule ? it.rule(c) : id; const out = { kind: it.kind, fieldRef: ns(field), lineRef: null, settled: it.settled || 'regulation', rule: ITEMS.rules[ruleKey] };
    if (!out.rule) throw fail(`no rule for ${id}`);
    if (it.related) out.relatedFieldRef = ns(it.related);
    if (it.note) out.note = ITEMS.notes[it.note];
    return out;
  };
  const errors = errs.map((e) => {
    const field = e.it.fieldArg ? e.args.field : e.it.field; const out = { ...entry(e.id, e.it, field, ctx), severity: SEVERITY[e.it.kind] };
    if (e.id === 'X1') Object.assign(out, { relatedDocumentId: 'commercial-eob-1', relatedDocumentFieldRef: mismatchRefs[field], rule: ITEMS.rules.X1, ...(field === 'denialCode' ? { relatedFieldRef: ns('denialCodeMeaning') } : {}) });
    return out;
  });
  const decoys = [...decs.map((x) => entry(x.id, x.it, x.it.field, ctx)),
    ...Object.entries(STANDING).filter(([, s]) => s.on(ctx, k)).map(([id, s]) => entry(id, s, s.field, ctx))].map((x, i) => ({ id: `decoy-${i + 1}`, ...x }));
  locationProblems(errors, decoys);

  const data = {
    letter: f,
    mailing: d.mailing, planName: d.plan.name, insurerName: ins.name,
    _insurerId: insurer, _kind: ctx.kind, _claimType: ctx.claimType, _basis: ctx.basis,
  };
  const notice = { kind: ctx.kind, claimType: ctx.claimType, basis: ctx.basis, appealLevels: k.levels, selfFunded: true, grandfathered: false, singleEmployer: true, administrator: ins.name };
  return { data, errors, decoys, notice, claim, printed, at: about.at ?? null, provider: about.provider };
}

// No two entries at one element, and no decoy at (or relating to) an element an error sits at or relates to.
function locationProblems(errors, decoys) {
  const locs = (x) => [x.fieldRef, x.relatedFieldRef].filter(Boolean);
  const all = [...errors, ...decoys].map((x) => x.fieldRef);
  if (new Set(all).size !== all.length) throw fail('two items at one element');
  const errLocs = new Set(errors.flatMap(locs));
  if (decoys.some((d) => locs(d).some((l) => errLocs.has(l)))) throw fail('a decoy at an error\'s element');
}

// Dates. Post-service: the EOB's receipt and processing date (the letter is dated the day the EOB was processed).
// Pre-service: received on a 2026 business day, decided within 15 days (E14: 31 to 40, no extension). Final: the
// appeal received 10 to 150 days after the initial notice and decided 5 to 14 days later, within 2026.
function letterDates(rng, ctx, k, about) {
  const START = '2026-01-05'; const END = '2026-12-31';
  const business = (iso) => { let x = iso; while (!isBusinessDay(x)) x = addDays(x, 1); return x; };
  if (ctx.kind === 'post-service') {
    const out = { received: about.received, notice: about.decided };
    if (k.extension) { out.extension = addDays(about.received, intBetween(rng, 20, 29)); out.expected = addDays(about.received, 45); }
    return out;
  }
  if (ctx.kind === 'pre-service') {
    const received = business(addDays(START, intBetween(rng, 0, 270)));
    const notice = addDays(received, k.late ? intBetween(rng, 31, 40) : intBetween(rng, 3, 15));
    return { received, notice, planned: addDays(notice, intBetween(rng, 14, 45)) };
  }
  // final: the initial decision, then the appeal
  let initialNotice; let appeal; let notice;
  if (ctx.noticeDate) {
    notice = ctx.noticeDate; appeal = addDays(notice, -intBetween(rng, 5, 14)); initialNotice = addDays(appeal, -intBetween(rng, 10, 150));
  } else {
    initialNotice = ctx.claimType === 'post-service' ? about.decided : addDays(business(addDays(START, intBetween(rng, 0, 120))), intBetween(rng, 3, 15));
    const room = daysBetween(initialNotice, END) - 14;
    appeal = addDays(initialNotice, intBetween(rng, 10, Math.min(150, room))); notice = addDays(appeal, intBetween(rng, 5, 14));
  }
  return { received: appeal, notice, planned: ctx.claimType === 'pre-service' ? addDays(notice, intBetween(rng, 14, 45)) : null };
}

// The external review deadline for a notice received on `iso`: four calendar months later; if that day does not
// exist, the first day of the fifth month (29 CFR 2590.715-2719(d)(2)(i)).
export function fifthMonthDeadline(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const ym = m + 4; const yy = y + Math.floor((ym - 1) / 12); const mm = ((ym - 1) % 12) + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  if (d <= last) return `${yy}-${String(mm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const ny = mm === 12 ? yy + 1 : yy; const nm = mm === 12 ? 1 : mm + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-01`;
}

// Another provider's name of the same form: a facility with another of the lexicon's prefixes, a clinician with
// another surname.
function otherName(rng, name) {
  const words = name.split(' ');
  if (FACILITY_PARTS.prefix.includes(words[0])) return [pickOne(rng, FACILITY_PARTS.prefix.filter((p) => p !== words[0])), ...words.slice(1)].join(' ');
  const i = words.findIndex((w) => PROVIDER_LAST.includes(w.replace(/,$/, '')));
  if (i < 0) throw fail('provider name');
  const was = words[i].replace(/,$/, ''); words[i] = words[i].replace(was, pickOne(rng, PROVIDER_LAST.filter((p) => p !== was)));
  return words.join(' ');
}
