// index.js — generateData({ type, scenario, seed, overrides }) -> { data, groundTruth }
// A scenario file (scenarios/<type>/<slug>.json) is:
//   { type, slug, status, description, period: { start, end }, claimCount, claimShapes?, referenceSurname?,
//     deductibleMetBefore?, qmb?, year?, dateOfNotice?, mutations: [{ op, args, kind?, severity?, rule?, note? }],
//     decoys?: [{ op, args, rule, kind?, note? }], sources: [{ what, source }] }
// See packages/core/README.md for the field-by-field description.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeRng, intBetween } from './rng.js';
import { makePlace, makeBeneficiary } from './entities.js';
import { makeEncounters, CATALOG, CLAIM_SHAPE_NAMES } from './encounter.js';
import { adjudicatePartB, ANNUAL } from './rules.js';
import { fail, inCents } from './ma-mutations.js';
import { scalarText } from '../scalar-text.js';
import { applyMutations, applyDecoys, settleTotals } from './mutations.js';
import { resolveVariant, variantRecord } from '../variants.js';
import { assembleMsn } from './msn.js';
import { outcomeEntries } from './msn-companion.js';
import { flattenFields } from './fields.js';
import { scenarioRoles, companionRng, asCompanion } from '../companions.js';
import { generateCommercialDenial, DENIAL_TYPE } from './commercial-denial.js';
import { generateMaDenial, checkMaDenialScenario, MA_DENIAL_TYPE, TEXT as MA_DENIAL_TEXT } from './ma-denial.js';
import { generateAbn, checkAbnScenario, ABN_TYPE } from './abn.js';
import { generateGfe, checkGfeScenario, GFE_TYPE } from './gfe.js';
import { generatePartD, checkPartDScenario, PARTD_TYPE } from './part-d.js';
import { assembleSelfPayStatement, selfPayKey, SELF_PAY_TYPE } from './self-pay-statement.js';
import { partFields } from './fixed-parts.js';
export { flattenFields };
import { assembleItemizedBill } from './itemized-bill.js';
import { assembleStatement, STATEMENT_TYPE, PAIRED_TYPES, BILL_VARIANTS, pairMessage } from './provider-statement.js';
import { generateCommercial, COMMERCIAL_TYPE, printedFields, checkInsurer } from './commercial-eob.js';
import { CATALOG as COMMERCIAL_CATALOG } from './commercial/adjudicate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SCENARIOS_DIR = path.resolve(__dirname, '../../scenarios');

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function listScenarios(type) {
  if (!SLUG.test(scalarText(type))) throw new Error('invalid type slug');
  const dir = path.join(SCENARIOS_DIR, type);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
}
export function loadScenario(type, slug) {
  if (!SLUG.test(scalarText(type)) || !SLUG.test(scalarText(slug))) throw new Error('invalid type or scenario slug');
  const p = path.join(SCENARIOS_DIR, type, `${slug}.json`);
  if (!fs.existsSync(p)) throw new Error('scenario not found');
  const s = JSON.parse(fs.readFileSync(p, 'utf-8'));
  if (!Array.isArray(s.sources) || s.sources.length === 0) throw new Error('scenario has no sources[] — required');
  scenarioRoles(type, s);   // a companion role the type does not have is refused
  return s;
}
// One assembler per document type. An assembler receives { rng, beneficiary, adjudicated, period, dateOfNotice, year,
// groundTruthErrors } and returns the data object its templates read; keys starting with "_" are not rendered and
// not flattened into ground-truth fields. `_groundTruth` may override the entities block (providers, identifiers, payer).
import { assemblePpoEob, assembleHmoEob } from './ma-eob.js';
const CATALOG_BY_CODE = Object.fromEntries(CATALOG.services.map((s) => [s.code, s]));
export const ASSEMBLERS = { msn: assembleMsn, 'itemized-bill': assembleItemizedBill, 'ppo-eob': assemblePpoEob, 'hmo-eob': assembleHmoEob };
export const DATA_DIR_FOR_STOCK = path.resolve(__dirname, '../../data');

// The scenario's own figures (from its file or a caller's overrides), held to what the documents can print before
// anything is drawn: a whole number of claims up to the most any check renders (16), known claim shapes, real dates in
// order within one calendar year (the year whose figures the document uses, which the reference data must cover), a
// notice date at most MAX_NOTICE_DAYS after the period, and a deductible already met in whole cents. Every date the
// generator derives (notice, appeal deadline, a shifted or repeated service) then stays within a year or so of it.
const MAX_CLAIMS = 16; const MAX_NOTICE_DAYS = 90;
const daysAfter = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const realDate = (v) => typeof v === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
function checkScenario(type, sc) {
  const max = MAX_CLAIMS;
  if (!Number.isInteger(sc.claimCount) || sc.claimCount < 1 || sc.claimCount > max) throw fail('badClaimCount', { type, max });
  if (sc.claimShapes !== undefined && !(Array.isArray(sc.claimShapes) && sc.claimShapes.every((s) => s === null || s === undefined || s === '' || CLAIM_SHAPE_NAMES.includes(s)))) throw fail('badShape', { type, known: CLAIM_SHAPE_NAMES.join(', ') });
  const p = sc.period;
  if (!p || typeof p !== 'object' || !realDate(p.start) || !realDate(p.end) || p.end < p.start || p.start.slice(0, 4) !== p.end.slice(0, 4)) throw fail('badPeriod', { type });
  const year = Number(p.start.slice(0, 4));
  if (sc.year !== undefined && sc.year !== year) throw fail('yearNotPeriod', { type });   // one year's figures for the whole document
  if (!Object.prototype.hasOwnProperty.call(ANNUAL.years, String(year))) throw fail('badYear', { type });
  if (sc.dateOfNotice !== undefined && !(realDate(sc.dateOfNotice) && sc.dateOfNotice >= p.end && daysAfter(p.end, sc.dateOfNotice) <= MAX_NOTICE_DAYS)) throw fail('badNoticeDate', { type, max: MAX_NOTICE_DAYS });
  const ded = ANNUAL.years[String(year)].partB.deductible;
  if (sc.deductibleMetBefore !== undefined && !(inCents(sc.deductibleMetBefore) && sc.deductibleMetBefore >= 0 && sc.deductibleMetBefore <= ded)) throw fail('deductibleRange', { type });
}

// A Medicare Advantage EOB and the provider's statement for one of its claims (provider-statement.js): the EOB is
// generateData's EOB, unchanged; the statement is drawn from a stream of its own (the seed, the type, the scenario and
// "pair-bill"). Returns { eob: { data, groundTruth }, statement: { data, groundTruth } }; the two keys are linked when
// they are written (render), by the documents' ids or file names.
export function generatePair({ type, scenario, seed = 'claimseed', overrides = {}, layoutVariant = null, bill = 'clean', billParams = null, orClean = false, who = 'pair' }) {
  if (!PAIRED_TYPES.includes(type)) throw Object.assign(new Error(pairMessage('pairTypes', who)), { code: 'PAIR' });
  if (typeof bill !== 'string' || !BILL_VARIANTS.includes(bill)) throw Object.assign(new Error(pairMessage('billVariant', who)), { code: 'PAIR' });
  const eob = generateDocument({ type, scenario, seed, overrides, layoutVariant });
  const st = assembleStatement({ rng: makeRng(seed, type, scenario, 'pair-bill'), eob, type, variant: bill, params: billParams, orClean, who });
  const k = eob.groundTruth;
  const groundTruth = {
    schemaVersion: '1.6', seed: k.seed, scenario: k.scenario,
    documents: [{ id: `${STATEMENT_TYPE}-1`, type: STATEMENT_TYPE, layout: STATEMENT_TYPE, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null,
      fields: flattenFields(st.data), entities: st.entities }],
    claims: [st.claim], deductibleMetBefore: k.deductibleMetBefore,
    errors: st.errors, decoys: st.decoys, documentGaps: [], adversarial: false,
    sources: k.sources, pricing: k.pricing,
    pair: { role: 'bill', with: null, claim: st.claimIndex, variant: st.variant, params: st.params },
  };
  return { eob: { data: eob.data, groundTruth: eob.groundTruth }, statement: { data: st.data, groundTruth } };
}

export function generateData(options) {
  const { data, groundTruth, companions } = generateDocument(options);
  // a notice's companions ([{ role, type, data, groundTruth }]), when its generator draws them (no existing type does)
  return companions ? { data, groundTruth, companions } : { data, groundTruth };
}
// generateData's work, with what a document paired with it (a provider's statement) is built from: the beneficiary,
// the Part B claims the plan re-adjudicated (their providers) and the notice date. Nothing here draws more.
export function generateDocument({ type, scenario, seed = 'claimseed', overrides = {}, layoutVariant = null }) {
  // the type and scenario are slugs and the seed is text or a number (written out); any other value is refused before
  // it is converted or used to look anything up
  if (!SLUG.test(scalarText(type)) || !SLUG.test(scalarText(scenario))) throw new Error('invalid type or scenario slug');
  if (scalarText(seed) === '') throw new Error('invalid seed');
  // a layout variant is checked first and drawn from a stream of its own: it moves no draw of the document
  const variant = resolveVariant(type, layoutVariant, seed);
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('invalid overrides');
  checkInsurer({ type, insurer: overrides.insurer }, 'generate');   // the commercial EOB's only, whatever the type
  const sc = { ...loadScenario(type, scenario), ...overrides };
  if (type === COMMERCIAL_TYPE) return commercialDocument({ type, scenario, sc, seed, insurer: overrides.insurer ?? null });
  if (type === DENIAL_TYPE) return denialDocument({ type, scenario, sc, seed });
  if (type === MA_DENIAL_TYPE) return maDenialDocument({ type, scenario, sc, seed });
  if (type === ABN_TYPE) return abnDocument({ type, scenario, sc, seed });
  if (type === GFE_TYPE) return gfeDocument({ type, scenario, sc, seed });
  if (type === PARTD_TYPE) return partDDocument({ type, scenario, sc, seed });
  checkScenario(type, sc);
  const rng = makeRng(seed, type, scenario);
  const place = makePlace(rng);
  const beneficiary = makeBeneficiary(rng, place, { referenceSurname: !!sc.referenceSurname });
  if (sc.qmb) beneficiary.qmb = true;
  const claims = makeEncounters(rng, place, { claimCount: sc.claimCount, claimShapes: sc.claimShapes, periodStart: sc.period.start, periodEnd: sc.period.end });
  return partBDocument({ type, scenario, sc, seed, rng, beneficiary, claims, variant });
}
// The Medicare document of a set of claims already drawn (the encounters, before adjudication): adjudicated under
// Part B, run through the scenario's operations and assembled by the type's assembler, with its answer key. The rng
// continues the caller's stream, so a document built here draws exactly as generateDocument's own. A companion (a
// notice's MSN or MA EOB) is built here from the notice's claim.
// companion: an MSN beside an advance notice (its marked lines print their CMS messages and key as the MSN type does).
export function partBDocument({ type, scenario, sc, seed, rng, beneficiary, claims, variant = null, companion = false }) {
  if (companion && type !== 'msn') throw new Error('partBDocument: MSN only');
  checkScenario(type, sc);
  const year = sc.year || Number(sc.period.start.slice(0, 4));
  const adjudicated = adjudicatePartB(claims, { year, deductibleMetBefore: sc.deductibleMetBefore ?? 0, rng });
  const assemble = ASSEMBLERS[type]; if (!assemble) throw new Error('no assembler for type');
  // The Medicare Advantage layouts (assemble.maOps) re-adjudicate the claims under the plan, so they run their own
  // operations on the plan's figures (ma-mutations.js); every other layout gets the Part B operations here.
  let errors = []; let decoys = [];
  if (!assemble.maOps) {
    const ctx = { type, claims: adjudicated.claims, params: adjudicated.params, period: sc.period, deductibleMetBefore: sc.deductibleMetBefore ?? 0 };
    const planted = applyMutations(ctx, sc.mutations || []); const placed = applyDecoys(ctx, sc.decoys || [], planted);
    settleTotals(ctx);   // a shifted claim total, on the lines as every operation left them
    if (companion) planted.push(...outcomeEntries(adjudicated));
    errors = planted.map((e) => ({ documentId: `${type}-1`, ...e }));
    decoys = placed.map((d) => ({ id: d.id, kind: d.kind, documentId: `${type}-1`, ...d }));
  }
  const dateOfNotice = sc.dateOfNotice || (() => { const d = new Date(sc.period.end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + intBetween(rng, 5, 12)); return d.toISOString().slice(0, 10); })();
  const stockPath = path.join(DATA_DIR_FOR_STOCK, type, 'stock-content.json');
  const stock = fs.existsSync(stockPath) ? JSON.parse(fs.readFileSync(stockPath, 'utf-8')) : {};
  const data = assemble({ rng, beneficiary, adjudicated, period: sc.period, dateOfNotice, year, groundTruthErrors: errors, stock, catalogByCode: CATALOG_BY_CODE, ...(companion ? { companion } : {}),
    ...(assemble.maOps ? { mutations: sc.mutations || [], decoys: sc.decoys || [], maState: { maPriorOop: sc.maPriorOop, maDeductibleMetBefore: sc.maDeductibleMetBefore } } : {}) });
  if (assemble.maOps) {
    errors = data._groundTruthErrors.map((e) => ({ documentId: `${type}-1`, ...e }));
    decoys = data._groundTruthDecoys.map((d) => ({ id: d.id, kind: d.kind, documentId: `${type}-1`, ...d }));
  }
  data.scenario = scenario; data._dateOfNotice = dateOfNotice;
  if (variant) Object.defineProperty(data, '_variant', { value: variant, enumerable: false });   // for the renderer; never in fields or JSON   // not printed: the date an 835 written beside it carries
  const gtOverrides = data._groundTruth || {};
  // Every error carries two references: `lineRef` into the adjudication model (groundTruth.claims — the same
  // shape for every document type) and `fieldRef`, the corresponding path into documents[0].fields for this layout.
  const fieldPaths = data._fieldPaths || DEFAULT_FIELD_PATHS;
  for (const e of errors) { e.fieldRef = fieldRefFor(e.lineRef, fieldPaths); if (e.relatedLineRef) e.relatedFieldRef = fieldRefFor(e.relatedLineRef, fieldPaths); }
  for (const d of decoys) { d.fieldRef = fieldRefFor(d.lineRef, fieldPaths); if (d.relatedLineRef) d.relatedFieldRef = fieldRefFor(d.relatedLineRef, fieldPaths); }
  const groundTruth = {
    schemaVersion: '1.3', seed: String(seed), scenario: `${type}.${scenario}`,
    // pages and sha256 are null from `generate`; the CLI's render step fills them from the finished PDF.
    documents: [{ id: `${type}-1`, type, layout: type, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null,
      fields: flattenFields(data), entities: {
        patient: { name: beneficiary.name, address: beneficiary.addressLines.join(', ') },
        providers: gtOverrides.providers || adjudicated.claims.map((c) => ({ name: c.provider.name, npi: c.provider.npi, specialty: c.provider.specialty, address: c.provider.addressLines.join(', '), participating: true })),
        payer: gtOverrides.payer || { name: 'Medicare', planType: 'Original Medicare Part B' },
        identifiers: gtOverrides.identifiers || { mbi: beneficiary.mbi, ...Object.fromEntries((data.claims || []).map((c, i) => [`claimNumber[${i}]`, c.claimNumber])) },
      } }],
    claims: gtOverrides.claims || adjudicated.claims.map((c, i) => ({ claimNumber: data.claims?.[i]?.claimNumber ?? null, provider: c.provider.name, dateOfService: c.dateOfService,
      // the patient's share in its parts (Part B has no copay; a denied line the patient may be billed for is non-covered)
      lines: c.lines.map((l) => ({ code: l.code, units: l.units, dateOfService: l.dateOfService, charged: l.charged, allowed: l.allowed, approved: !!l.approved, paid: l.paid ?? null, toDeductible: l.toDeductible ?? null,
        coinsurance: l.coinsurance ?? null, copay: 0, nonCovered: l.approved ? 0 : (l.patientMayBeBilled ?? 0), patientMayBeBilled: l.patientMayBeBilled ?? null })),
      totals: c.totals })),
    // the deductible already met before this document's claims, so the lines' deductible adds up to the printed amount
    deductibleMetBefore: gtOverrides.deductibleMetBefore ?? (sc.deductibleMetBefore ?? 0),
    errors, decoys, documentGaps: [], adversarial: false,
    sources: [...(sc.sources || []), ...CATALOG.sources],
    pricing: { status: CATALOG.priceSource, year: CATALOG.year },
  };
  // a varied document: schema 1.4, the variant's layout name and its record; nothing else in the key changes
  if (variant) { groundTruth.schemaVersion = '1.4'; Object.assign(groundTruth.documents[0], { layout: variant.layout, layoutVariant: variantRecord(variant) }); }
  return { data, groundTruth, context: { beneficiary, adjudicated, dateOfNotice } };
}
// The commercial employer-plan EOB (commercial-eob.js): answer key 1.7, with the plan's facts per line (network,
// protection, recognized amount), the accumulators before and after, the insurer and each printed claim's payee.
function commercialDocument({ type, scenario, sc, seed, insurer }) {
  const g = generateCommercial({ scenario, sc, seed, insurer });
  g.data.scenario = scenario;
  return { data: g.data, groundTruth: commercialKey(g, { scenario: `${type}.${scenario}`, seed, sources: sc.sources }), context: { commercial: g } };
}
// The answer key of a commercial EOB drawn by generateCommercial (its own document, or a denial letter's companion).
export function commercialKey(g, { scenario, seed, sources }) {
  const type = COMMERCIAL_TYPE; const { data } = g;
  const errors = g.errors.map((e) => ({ documentId: `${type}-1`, ...e })); const decoys = g.decoys.map((d) => ({ id: d.id, kind: d.kind, documentId: `${type}-1`, ...d }));
  const pf = printedFields(data);   // what the page prints, in its words
  const groundTruth = {
    schemaVersion: '1.7', seed: String(seed), scenario,
    documents: [{ id: `${type}-1`, type, layout: type, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null,
      fields: flattenFields(pf), entities: {
        patient: { name: data.patient.name, address: `${data.mailing.street}, ${data.mailing.cityStateZip}` },
        providers: g.keyClaims.map((c, i) => ({ name: c.provider, npi: c.payee.npi, specialty: pf.claims[i].specialty, participating: c.payee.network === 'in' })),
        payer: { name: g.insurer.name, planType: 'self-funded employer plan' },
        identifiers: { memberId: data.patient.memberId, groupNumber: data.plan.groupNumber, ...Object.fromEntries(data.claims.map((c, i) => [`claimNumber[${i}]`, c.claimNumber])) },
      } }],
    claims: g.keyClaims.map(({ encounter, specialty, payee, facility, emergency, ...c }) => ({ ...c, payee, facility, emergency })),
    deductibleMetBefore: null,
    plan: { design: g.design, tier: g.tier, insurer: g.insurer.id, sponsor: g.sponsor.name, before: g.before, after: g.adjudicated.accumulators, stateLaw: g.adjudicated.stateLaw,
      providerNotices: g.adjudicated.claims.flatMap((c, ci) => c.providerNotices.map((n) => ({ claimNumber: g.keyClaims.find((k) => k.encounter === ci && k.payee.key === n.payee).claimNumber, ...n }))) },
    errors, decoys, documentGaps: [], adversarial: false,
    sources: [...(sources || [])],
    pricing: { status: 'commercial reference data', year: COMMERCIAL_CATALOG.year },
  };
  return groundTruth;
}
// The ERISA denial letter (commercial-denial.js): answer key 1.8, its printed elements as `commercial-denial.<element>`,
// the notice's facts, and on a post-service letter the clean commercial EOB of the same claim as its companion.
function denialDocument({ type, scenario, sc, seed }) {
  const roles = scenarioRoles(type, sc);
  const g = generateCommercialDenial({ scenario, sc, seed, companionRng: companionRng(seed, type, scenario, 'eob') });
  const { data } = g; data.scenario = scenario;
  const fields = { ...Object.fromEntries(Object.entries(data.letter).map(([k, v]) => [`${type}.${k}`, v])), 'metadata.pageCount': null };
  const ins = g.notice.administrator; const d = g.claim.data;
  const groundTruth = {
    schemaVersion: '1.8', seed: String(seed), scenario: `${type}.${scenario}`,
    documents: [{ id: `${type}-1`, type, layout: type, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null, fields,
      entities: { patient: { name: d.patient.name, address: `${d.mailing.street}, ${d.mailing.cityStateZip}` },
        providers: [{ name: g.provider }], payer: { name: ins, planType: 'self-funded employer plan' },
        identifiers: { memberId: d.patient.memberId, ...(data.letter.claimNumber ? { claimNumber: data.letter.claimNumber } : {}) } } }],
    notice: g.notice, companions: [],
    errors: g.errors.map((e) => ({ documentId: `${type}-1`, ...e })), decoys: g.decoys.map((x) => ({ id: x.id, kind: x.kind, documentId: `${type}-1`, ...x })),
    documentGaps: [], adversarial: false, sources: [...sc.sources],
  };
  const out = { data, groundTruth, context: { commercial: g.claim } };
  if (roles.includes('eob')) {
    d.scenario = scenario;
    out.companions = [{ role: 'eob', type: COMMERCIAL_TYPE, data: d, groundTruth: asCompanion(commercialKey(g.claim, { scenario: `${type}.${scenario}`, seed, sources: sc.sources })) }];
    groundTruth.companions = [{ role: 'eob', with: null }];
  }
  return out;
}
// The integrated denial notice (ma-denial.js): answer key 1.8, its printed elements as `ma-denial.<element>` (the two
// long fixed texts in parts), the notice's facts, and on a payment notice its companion: the HMO EOB of the same
// month, built from the notice's companion stream with the denied out-of-network line as claim 0, keyed by its own
// type's rules.
const MA_PARTS = ['howToAppeal', 'otherFormat'];
function maDenialDocument({ type, scenario, sc, seed }) {
  const roles = scenarioRoles(type, sc);
  checkMaDenialScenario(sc);
  let eob = null;
  if (roles.includes('eob')) {
    const rng = companionRng(seed, type, scenario, 'eob');
    const month = intBetween(rng, 2, 10); const mm = String(month).padStart(2, '0');
    const period = { start: `2026-${mm}-01`, end: new Date(Date.UTC(2026, month, 0)).toISOString().slice(0, 10) };
    const esc = { ...loadScenario('hmo-eob', 'baseline-clean'), referenceSurname: false, claimCount: 3, claimShapes: ['RAD'], period,
      mutations: [{ op: 'ma-deny-out-of-network', args: { claim: 0, note: MA_DENIAL_TEXT.eobNote } }], decoys: [] };
    const place = makePlace(rng); const beneficiary = makeBeneficiary(rng, place);
    const claims = makeEncounters(rng, place, { claimCount: esc.claimCount, claimShapes: esc.claimShapes, periodStart: period.start, periodEnd: period.end });
    eob = partBDocument({ type: 'hmo-eob', scenario, sc: esc, seed, rng, beneficiary, claims });
    eob.period = period;   // the month the EOB covers: the notice's request arrives within it
  }
  const g = generateMaDenial({ scenario, sc, seed, eob });
  const { data } = g; data.scenario = scenario;
  const fields = {};
  for (const [k, v] of Object.entries(data.notice)) Object.assign(fields, MA_PARTS.includes(k) ? partFields(`${type}.${k}`, v) : { [`${type}.${k}`]: v });
  fields['metadata.pageCount'] = null;
  const b = g.beneficiary;
  const groundTruth = {
    schemaVersion: '1.8', seed: String(seed), scenario: `${type}.${scenario}`,
    documents: [{ id: `${type}-1`, type, layout: type, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null, fields,
      entities: { patient: { name: b.name }, providers: g.provider ? [{ name: g.provider }] : [],
        payer: { name: MA_DENIAL_TEXT.contacts.mail[0], planType: 'Medicare Advantage HMO' }, identifiers: { memberId: b.memberId } } }],
    notice: g.notice, companions: [],
    errors: g.errors.map((e) => ({ documentId: `${type}-1`, ...e })), decoys: g.decoys.map((x) => ({ id: x.id, kind: x.kind, documentId: `${type}-1`, ...x })),
    documentGaps: [], adversarial: false, sources: [...sc.sources],
  };
  const out = { data, groundTruth, context: { beneficiary: b } };
  if (eob) {
    eob.data.scenario = scenario; eob.groundTruth.scenario = `${type}.${scenario}`;
    out.companions = [{ role: 'eob', type: 'hmo-eob', data: eob.data, groundTruth: asCompanion(eob.groundTruth) }];
    groundTruth.companions = [{ role: 'eob', with: null }];
  }
  return out;
}
// The Advance Beneficiary Notice (abn.js): answer key 1.8, its printed fields as `abn.<field>` (the PRA statement in
// parts), the notice's facts, and on a professional notice its companion: the MSN of the same claims, adjudicated
// from the notice's companion stream with the listed lines' outcomes marked, keyed by its own type's rules.
function abnDocument({ type, scenario, sc, seed }) {
  scenarioRoles(type, sc); checkAbnScenario(sc);
  const buildMsn = sc.kind !== 'professional' ? null : ({ beneficiary, claims, period, deductibleMetBefore }) => {
    const msc = { ...loadScenario('msn', 'baseline-clean'), referenceSurname: false, claimCount: claims.length, period, deductibleMetBefore, mutations: [], decoys: [] };
    return partBDocument({ type: 'msn', scenario, sc: msc, seed, rng: companionRng(seed, type, scenario, 'msn'), beneficiary, claims, companion: true });
  };
  const g = generateAbn({ scenario, sc, seed, buildMsn });
  const { data } = g; data.scenario = scenario;
  const fields = {};
  for (const [k, v] of Object.entries(g.fields)) Object.assign(fields, k === 'text.disclosure' ? partFields(`${type}.${k}`, v) : { [`${type}.${k}`]: v });
  fields['metadata.pageCount'] = null;
  const b = g.beneficiary;
  const groundTruth = {
    schemaVersion: '1.8', seed: String(seed), scenario: `${type}.${scenario}`,
    documents: [{ id: `${type}-1`, type, layout: type, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null, fields,
      entities: { patient: { name: b.name, address: b.addressLines.slice(1).join(', ') },
        providers: [{ name: g.notifier.name, npi: g.notifier.npi, address: g.notifier.addressLines.join(', '), participating: true }],
        payer: { name: 'Medicare', planType: 'Original Medicare Part B' }, identifiers: {} } }],
    notice: g.notice, companions: [],
    errors: g.errors.map((e) => ({ documentId: `${type}-1`, ...e })), decoys: g.decoys.map((x) => ({ id: x.id, kind: x.kind, documentId: `${type}-1`, ...x })),
    documentGaps: [], adversarial: false, sources: [...sc.sources],
  };
  const out = { data, groundTruth, context: { beneficiary: b } };
  if (g.msn) {
    const m = g.msn; m.data.scenario = scenario; m.groundTruth.scenario = `${type}.${scenario}`;
    out.companions = [{ role: 'msn', type: 'msn', data: m.data, groundTruth: asCompanion(m.groundTruth) }];
    groundTruth.companions = [{ role: 'msn', with: null }];
  }
  return out;
}
// The Good Faith Estimate (gfe.js): answer key 1.8, its printed fields as `gfe.<field>`, the estimate's facts, and on
// a scheduled estimate its companion: the practice's self-pay statement of the same claim, assembled from the
// estimate's companion stream, keyed with no errors or decoys (the estimate is the notice under test).
function gfeDocument({ type, scenario, sc, seed }) {
  scenarioRoles(type, sc); checkGfeScenario(sc);
  let st = null;
  const buildStatement = sc.kind !== 'scheduled' ? null : (claim) => {
    const data = assembleSelfPayStatement({ rng: companionRng(seed, type, scenario, 'bill'), claim }); data.scenario = scenario;
    st = { data, groundTruth: selfPayKey({ data, claim, seed, scenario: `${type}.${scenario}`, sources: sc.sources }) };
    return st;
  };
  const g = generateGfe({ scenario, sc, seed, buildStatement });
  const { data } = g; data.scenario = scenario;
  const fields = { ...Object.fromEntries(Object.entries(g.fields).map(([k, v]) => [`${type}.${k}`, v])), 'metadata.pageCount': null };
  const groundTruth = {
    schemaVersion: '1.8', seed: String(seed), scenario: `${type}.${scenario}`,
    documents: [{ id: `${type}-1`, type, layout: type, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null, fields,
      entities: { patient: { name: g.patient.name, dob: g.patient.dob }, providers: [{ name: g.provider.name, npi: g.provider.npi, address: g.provider.addressLines.join(', ') }],
        identifiers: { taxId: g.provider.tin } } }],
    notice: g.notice, companions: [],
    errors: g.errors.map((e) => ({ documentId: `${type}-1`, ...e })), decoys: g.decoys.map((x) => ({ id: x.id, kind: x.kind, documentId: `${type}-1`, ...x })),
    documentGaps: [], adversarial: false, sources: [...sc.sources],
  };
  const out = { data, groundTruth, context: {} };
  if (st) {
    out.companions = [{ role: 'bill', type: SELF_PAY_TYPE, data: st.data, groundTruth: st.groundTruth }];
    groundTruth.companions = [{ role: 'bill', with: null }];
  }
  return out;
}
// The monthly Part D EOB (part-d.js): answer key 1.8, its printed fields as `part-d-eob.<field>`, the month's facts;
// no companion.
function partDDocument({ type, scenario, sc, seed }) {
  scenarioRoles(type, sc); checkPartDScenario(sc);
  const g = generatePartD({ scenario, sc, seed });
  const { data } = g; data.scenario = scenario;
  const fields = { ...Object.fromEntries(Object.entries(g.fields).map(([k, v]) => [`${type}.${k}`, v])), 'metadata.pageCount': null };
  const groundTruth = {
    schemaVersion: '1.8', seed: String(seed), scenario: `${type}.${scenario}`,
    documents: [{ id: `${type}-1`, type, layout: type, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null, fields,
      entities: { patient: { name: g.member.name }, providers: [{ name: g.plan.name }], identifiers: { memberId: g.fields.memberId } } }],
    notice: g.notice, companions: [],
    errors: g.errors.map((e) => ({ documentId: `${type}-1`, ...e })), decoys: g.decoys.map((x) => ({ id: x.id, kind: x.kind, documentId: `${type}-1`, ...x })),
    documentGaps: [], adversarial: false, sources: [...sc.sources],
  };
  return { data, groundTruth, context: {} };
}
const DEFAULT_FIELD_PATHS = { line: (i, j) => `claims[${i}].lineItems[${j}]`, totals: (i, field) => `claims[${i}].claimTotal.${field}` };
function fieldRefFor(lineRef, fp) {
  if (!lineRef) return null;
  let m = /^claims\[(\d+)\]\.lines\[(\d+)\]$/.exec(lineRef); if (m) return fp.line(Number(m[1]), Number(m[2]));
  m = /^claims\[(\d+)\]\.totals\.(\w+)$/.exec(lineRef); if (m) return fp.totals(Number(m[1]), m[2]);
  return null;
}
