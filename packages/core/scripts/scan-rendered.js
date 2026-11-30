#!/usr/bin/env node
// scan-rendered.js — render every scenario of every wired layout for N seeds and scan the extracted text with the
// same rules check-synthetic.js applies to the tree (scripts/lib/text-rules.js): real organization names
// (scripts/lib/brand-denylist.js), NPIs that do not start with 9, phone numbers outside geographic NNN-555-01xx
// (federal lines excepted), real-format Medicare numbers, homoglyph words — and, on EVERY page, the specimen band
// and watermark. On a type with statements, every scenario is rendered once more with its provider statement, and the
// statement gets the same checks. Runs in CI on every push.
//   node scripts/scan-rendered.js [--seeds 3] [--type msn] [--variants all|none] [--blind all|none] [--part i/m]
//   (--variants all: one more document per layout variant id of each type, the default; --blind all: blind documents
//   covering every scenario and every layout variant id of each type, as CI runs it; none, the default: no blind pass). A blind
//   document's band carries only its id and its values come from the seed drawn from a fixed salt; besides the rules
//   above, its file name, text, metadata and bytes are checked for anything its answer key gives away (the scenario,
//   its error kinds, decoy kinds and rules, the seed), with the checkout's test/leak-check.js.
import fs from 'fs'; import os from 'os'; import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import { findBrands } from './lib/brand-denylist.js';
import { phoneProblems, mixedScriptWords, REAL_MBI } from './lib/text-rules.js';
import { luhnCheckDigit } from '../src/generate/identifiers.js';
import { listScenarios, loadScenario } from '../src/generate/index.js';
import { RENDERERS } from '../src/layouts.js';
import { watermarkRectsPerPage } from './lib/pdf-markers.js';
import { norm, words, loadPublic, loadOriginal, loadVerifiedSentences, PLAN_NAMES, inlineSelectors, cssOf, textByLayout, pdfWords, assembledLines } from './lib/provenance.js';
import { generateData, generatePair } from '../src/generate/index.js';
import { PAIRED_TYPES } from '../src/generate/provider-statement.js';
import { variantIds } from '../src/variants.js';
import { blindSeed, blindId, blindCompanionId } from '../src/blind.js';
import { scenarioRoles } from '../src/companions.js';
import { scanJobs, CI_SCAN, ciPartCount } from './lib/rendered-plan.js';
import { parseIndex, partOf, partTooSlow, DOC_SECONDS, DRIFT } from './lib/test-plan.js';

const args = process.argv.slice(2);
// an option without a value, or a count that is not a whole number of at least 1, is refused rather than read as a default
// or as zero (which would scan nothing and report success)
const flag = (n, d) => {
  const i = args.indexOf(`--${n}`); if (i < 0) return d;
  const v = args[i + 1]; if (v === undefined || v === '' || v.startsWith('--')) { console.error(`--${n} needs a value`); process.exit(2); }
  return v;
};
const seeds = Number(flag('seeds', '2')); const only = flag('type', null); const variants = flag('variants', 'all'); const blindPass = flag('blind', 'none');
if (!['all', 'none'].includes(variants)) { console.error('--variants must be all or none'); process.exit(2); }
if (!['all', 'none'].includes(blindPass)) { console.error('--blind must be all or none'); process.exit(2); }
// --part i/m (CI): the documents whose index in the scan's list is i - 1 modulo m, with CI's options only; m must be
// the plan's count (scripts/lib/rendered-plan.js), so the parts CI runs cover the list exactly once
const partArg = flag('part', null); let part = null;
if (partArg !== null) {
  part = parseIndex(partArg);
  if (!part) { console.error('--part takes i/m, whole numbers with 1 <= i <= m'); process.exit(2); }
  if (only || variants !== CI_SCAN.variants || blindPass !== CI_SCAN.blind || seeds !== CI_SCAN.seeds) { console.error(`--part runs with CI's options only (--seeds ${CI_SCAN.seeds} --blind ${CI_SCAN.blind}, no --type or --variants none)`); process.exit(2); }
  const m = ciPartCount(); if (part.n !== m) { console.error(`--part: the plan has ${m} part(s), not ${part.n}; the CI matrix must come from ci-plan.js`); process.exit(2); }
}
const LEAK_CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), '../test/leak-check.js');
if (blindPass === 'all' && !fs.existsSync(LEAK_CHECK)) { console.error('--blind all needs a checkout (test/leak-check.js); pass --blind none to leave the blind pass out'); process.exit(2); }
const leak = blindPass === 'all' ? await import(pathToFileURL(LEAK_CHECK).href) : null;
if (!Number.isSafeInteger(seeds) || seeds < 1) { console.error('--seeds must be a whole number of at least 1'); process.exit(2); }
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/cli.js');
const problems = []; let rendered = 0;
// Provenance of the printed text itself (not of the literals that produce it). The printed text is normalized and
// then BLANKED, whole string by whole string, of everything the tree is allowed to print beside prose: the document's
// own random values (names, addresses, identifiers, amounts — the strings that change between two seeds of the same
// scenario), the tree's own short strings (template text nodes, stock labels, catalog and scenario strings of fewer than
// six words), the band and the fictional plan names. Each blank is a separator no word run may cross. Every run of six
// consecutive words that survives must occur verbatim in a public-source snapshot or in the reviewed original
// sentences; a tree-sourced data string of six or more words (a generator constant, a catalog description, a scenario
// note) must be there as a whole. Only single-word labels are allowed as free tokens — never the words of longer
// strings, so a sentence composed from the vocabulary of the tree's own labels is reported.
// A sentence assembled from several whole short strings printed side by side (positioned boxes, columns, grid cells) is
// judged by geometry: the words of the PDF are grouped into the lines they print on, and on every line a run of six or
// more words must be verified text, except where the document's own values (names, amounts, dates), numbers, the start
// of a table or text column, or a table cell holding one of the document's data fields separate it
// (scripts/lib/provenance.js, assembledLines). verify-stock-sources.js judges the same assemblies at the source
// (concatenations, arrays, inline-split and side-by-side template text).
const CORE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = fs.existsSync(path.join(CORE, 'data/public-sources')) ? loadPublic(CORE) : null;
const ORIGINAL = loadOriginal(CORE);
const VERIFIED = PUB ? PUB + ' \n ' + [...ORIGINAL].join(' \n ') : '';
// coverage unit: every run of five consecutive words inside a verified sentence (a verified sentence that norm() has
// mangled at a bracketed insertion still covers the words around it; a sentence that is only partly verified is covered
// only in its verified part)
const GRAMS = new Set();
if (PUB) for (const sent of loadVerifiedSentences(CORE)) { const w = sent.split(' '); for (let i = 0; i + 5 <= w.length; i++) GRAMS.add(w.slice(i, i + 5).join(' ')); }
const SEP = ' | ';
const FREE = new Set();        // single-word labels (free tokens)
const SHORT = new Set();       // the tree's own strings of two to five words (blanked whole)
function allStrings(v, out = new Set()) {
  if (typeof v === 'string') out.add(v.trim());
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => allStrings(x, out));
  return out;
}
// a string is classified by its sentences, as verify-stock-sources judges it: pieces of one word are free tokens, pieces
// of two to five words are blanked whole, pieces of six or more words must be verified text (judged at the source)
const pieces = (v) => String(v).split(/(?<=[.!?])\s+|\n+|;\s+/).map(norm);
const classify = (v) => { for (const n of pieces(v)) { const w = words(n); if (w === 1) FREE.add(n); else if (w >= 2 && w < 6) SHORT.add(n); } };
for (const t of fs.readdirSync(path.join(CORE, 'data'))) {
  const sp = path.join(CORE, 'data', t, 'stock-content.json');
  if (fs.existsSync(sp)) for (const v of allStrings(JSON.parse(fs.readFileSync(sp, 'utf-8')))) classify(v);   // a stock SENTENCE is neither free nor blanked: it must be verified text
  const lp = path.join(CORE, 'data', t, 'labels.json');   // layout-variant label sets print like stock labels
  if (fs.existsSync(lp)) for (const v of allStrings(JSON.parse(fs.readFileSync(lp, 'utf-8')).sets)) classify(v);
}
{ const pp = path.join(CORE, 'data', 'pair.json'); if (fs.existsSync(pp)) for (const v of allStrings(JSON.parse(fs.readFileSync(pp, 'utf-8')).labels)) classify(v); }   // the provider statement's labels
function walkTpl(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walkTpl(p, out); else if (/\.(html|njk)$/.test(p)) out.push(p); } return out; }
const TPL_INLINE = inlineSelectors(walkTpl(path.join(CORE, 'templates')).map((f) => cssOf(fs.readFileSync(f, 'utf-8'))).join('\n'));
for (const f of walkTpl(path.join(CORE, 'templates'))) {
  const html = textByLayout(fs.readFileSync(f, 'utf-8').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/\{%\s*block\s+extra_styles\s*%\}[\s\S]*?\{%\s*endblock\s*%\}|\{%\s*macro\s+\w*[sS]tyles\b[\s\S]*?\{%\s*endmacro\s*%\}|\{#[\s\S]*?#\}/g, ' ').replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|<!--[\s\S]*?-->/g, '\n'), TPL_INLINE);   // a template's text nodes as laid out: an inline-level element does not end a piece, so a sentence split across inline blocks is never a set of short blanks
  for (const node of html.replace(/&[a-z]+;|&#\d+;/gi, ' ').split(/\n/)) classify(node);
}
for (const w of norm('synthetic specimen generated by claimseed for software testing not a real document seed ' + PLAN_NAMES.join(' ')).split(' ')) if (w) FREE.add(w);   // the band, and the fictional plan names (which norm() blanks)
const MONTHS = new Set('january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday'.split(' '));   // date formatting output
for (const w of MONTHS) FREE.add(w);
// occurrences of a normalized string in a token list (whole-word, longest strings first): the token indices covered
function occurrences(tokens, strings) {
  const hit = new Array(tokens.length).fill(false);
  const byLen = new Map();
  for (const g of strings) { const w = g.split(' ').filter(Boolean); if (w.length) byLen.set(w.length, [...(byLen.get(w.length) || []), w.join(' ')]); }
  const sets = [...byLen.entries()].sort((a, b) => b[0] - a[0]).map(([L, arr]) => [L, new Set(arr)]);
  for (let i = 0; i < tokens.length; i++) for (const [L, set] of sets) if (i + L <= tokens.length && set.has(tokens.slice(i, i + L).join(' '))) { for (let k = i; k < i + L; k++) hit[k] = true; break; }
  return hit;
}
function provenanceProblems(text, data, dataAlts, where, out, label = where) {
  if (!PUB) return new Set();
  // the document's strings: random values differ between seeds; what every seed prints identically came from the tree
  // (several alternative seeds, so a value two seeds happen to share — the same fictional facility — is still a value)
  const a = allStrings(data), bs = dataAlts.map((d) => allStrings(d));
  const random = new Set(), tree = new Set();
  for (const v of a) for (const n of pieces(v)) (bs.every((b) => b.has(v)) ? tree : random).add(n);
  const printed = norm(text.replace(/\f/g, ' '));
  for (const n of tree) if (words(n) >= 6 && !VERIFIED.includes(n) && printed.includes(n)) out.push(`${where}: data string neither public nor reviewed original: "${n.slice(0, 120)}"`);   // a tree-sourced string that reaches the page (ground-truth-only fields are judged at the source)
  for (const n of tree) if (words(n) === 1) FREE.add(n);   // single-word tree strings (department names, codes) are labels
  // 1. the document's own random values are REMOVED (a verified sentence that carries a value in a placeholder then reads as the reviewed form)
  const all = printed.split(' ').filter(Boolean);
  const rm = occurrences(all, [...random].filter((n) => words(n) >= 2));   // single-word values ("May", a surname) are free tokens below, never removed from inside a sentence
  const freeHere = new Set([...random].filter((n) => words(n) === 1));
  const w = all.filter((_, i) => !rm[i]);
  // 2. coverage by verified sentences of four or more words (longest match first), computed before any label is blanked,
  //    so a sentence that contains a label is still seen whole; a run is accepted where verified sentences meet end to end
  const covered = new Array(w.length).fill(false);
  const skip = (x) => freeHere.has(x) || MONTHS.has(x);   // a value printed where the reviewed sentence has a placeholder: stepped over when matching
  for (const c of [w.map((_, i) => i), w.map((_, i) => i).filter((i) => !skip(w[i]))])   // as printed, and with the values stepped over
    for (let a = 0; a + 5 <= c.length; a++) if (GRAMS.has(c.slice(a, a + 5).map((i) => w[i]).join(' '))) for (let k = a; k < a + 5; k++) covered[c[k]] = true;
  // a Latin word inside non-Latin text ("agent", "Mandarin" in the Chinese tagline) is part of a sentence whose words the
  // extraction does not delimit reliably; those sentences are verified at the source
  const nonLatin = w.map((x) => /[^\x00-\u024F]/.test(x));
  for (let i = 0; i < w.length; i++) if (!covered[i] && (nonLatin[i] || nonLatin[i - 1] || nonLatin[i + 1] || nonLatin[i - 2] || nonLatin[i + 2])) covered[i] = true;
  // 3. the tree's own short strings (labels, short stock and data pieces, the band) are blanks no window may cross
  const blankTok = occurrences(w, [...SHORT, ...[...tree].filter((n) => words(n) >= 2 && words(n) < 6), norm(label)].filter((n) => n.length >= 3));
  const unknown = new Set();
  for (let i = 0; i + 6 <= w.length; i++) {
    const g = w.slice(i, i + 6);
    if (g.some((x, k) => blankTok[i + k])) continue;
    if (g.filter((x) => /[^\x00-\u024F]/.test(x)).length >= 2) continue;   // non-Latin runs have no word boundaries in extraction (their stock sentences are verified at the source)
    const ok = (k) => covered[i + k] || FREE.has(g[k]) || freeHere.has(g[k]) || g[k].length <= 2 || /[^\x00-\u024F]/.test(g[k]);   // single-word labels and values
    if (g.every((x, k) => ok(k))) continue;
    const run = g.join(' ');
    if (!VERIFIED.includes(run)) unknown.add(run);
  }
  for (const n of unknown) out.push(`${where}: printed text neither public nor reviewed original: "${n}"`);
  return random;
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-scan-'));
const keys = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-scan-keys-'));   // a blind document's answer key goes apart from it
const SCAN_SALT = '5ca1ab1e0c0ffee05ca1ab1e0c0ffee0';   // fixed, so the blind pass scans the same documents every run
// The checks every rendered PDF gets: its printed text's provenance (against its own data and three alternates' values),
// real organization names and identifier formats, mixed scripts, and the specimen band and watermark on every page.
async function checkPdf(pdf, where, data, dataAlts, band) {
  const text = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf-8' });
  const values = provenanceProblems(execFileSync('pdftotext', ['-raw', pdf, '-'], { encoding: 'utf-8' }), data, dataAlts, where, problems, band);
  if (PUB) {
    for (const f of assembledLines(pdfWords(pdf), { grams: GRAMS, verified: VERIFIED, values: new Set([...values].filter(Boolean)), band, fields: new Set([...allStrings(data)].flatMap(pieces).filter((n) => words(n) >= 2)) }))
      problems.push(`${where}: printed line on page ${f.page} assembles text neither public nor reviewed original: "${f.text}" (printed as: ${f.line.slice(0, 160)})`);
  }
  for (const b of findBrands(text)) problems.push(`${where}: real organization name "${b}"`);
  for (const m of text.matchAll(/\b(\d{10})\b/g)) {
    const npi = m[1];
    if (npi[0] !== '9' && luhnCheckDigit('80840' + npi.slice(0, 9)) === +npi[9] && /npi/i.test(text.slice(Math.max(0, m.index - 40), m.index))) problems.push(`${where}: real-format NPI ${npi}`);
  }
  phoneProblems(text.normalize('NFKC'), where, problems);
  for (const m of text.matchAll(REAL_MBI)) problems.push(`${where}: real-format MBI ${m[0]}`);
  for (const w of mixedScriptWords(text)) problems.push(`${where}: word mixing scripts "${w}"`);
  const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf], { encoding: 'utf-8' }))?.[1] || 0);
  if (!pages) problems.push(`${where}: page count unreadable`);
  const rects = await watermarkRectsPerPage(pdf);
  for (let p = 1; p <= pages; p++) {
    const pt = execFileSync('pdftotext', ['-raw', '-f', String(p), '-l', String(p), pdf, '-'], { encoding: 'utf-8' }).replace(/\s+/g, '');
    if (!pt.includes('SYNTHETICSPECIMEN')) problems.push(`${where}: specimen band missing on page ${p}`);
    if (!(rects[p - 1] >= 100)) problems.push(`${where}: watermark missing on page ${p}`);
  }
}
async function scanOne(type, scenario, seed, { id = null, blind = false, bill = null } = {}) {
  const job = { type, scenario, seed, layoutVariant: id }; const bid = blind ? blindId(SCAN_SALT, job) : null;
  execFileSync(process.execPath, [CLI, 'render', type, scenario, '--seed', seed, '--out', work, ...(id ? ['--layout-variant', id] : []), ...(blind ? ['--blind-keys', keys, '--blind-salt', SCAN_SALT] : []), ...(bill ? ['--also', 'bill', '--bill', bill] : [])], { stdio: ['ignore', 'ignore', 'inherit'] });
  const stem = blind ? bid : `${type}_${scenario}_${seed}${id ? `.${id}` : ''}`; const pdf = path.join(work, `${stem}.pdf`); rendered++;
  if (bill) {   // the statement, judged as a document of its own with its own data and band
    const stPdf = path.join(work, `${stem}.bill.pdf`); rendered++;
    const st = (s) => generatePair({ type, scenario, seed: s, bill, orClean: true }).statement.data;
    await checkPdf(stPdf, `provider-statement/${scenario} (${type} ${bill}) seed ${seed}`, st(seed), ['-alt', '-alt2', '-alt3'].map((x) => st(seed + x)), `provider-statement / ${scenario} / seed ${seed}`);
    fs.rmSync(stPdf, { force: true }); fs.rmSync(path.join(work, `${stem}.bill.ground-truth.json`), { force: true });
  }
  const layout = id ? `${type}.${id}` : type; const where = blind ? `${layout}/${scenario} blind ${bid}` : `${layout}/${scenario} seed ${seed}`;
  // a blind document's values come from the seed drawn from the salt, and its band carries the id alone
  const gen = blind ? blindSeed(SCAN_SALT, job) : seed; const band = blind ? bid : `${layout} ${scenario} seed ${seed}`;
  const data = generateData({ type, scenario, seed: gen }).data, dataAlts = ['-alt', '-alt2', '-alt3'].map((x) => generateData({ type, scenario, seed: gen + x }).data);
  let tokens = null;   // blind: what the notice's key would give away (its companions are checked for it too)
  if (blind) {
    const keyFile = path.join(keys, `${bid}.ground-truth.json`); const key = JSON.parse(fs.readFileSync(keyFile, 'utf-8'));
    if (key.blind?.id !== bid) problems.push(`${where}: the answer key does not name the blind document's id`);
    tokens = leak.tokensOf(key);
    if (!tokens.includes(scenario) || !tokens.includes(seed)) problems.push(`${where}: the leak check was given no scenario or seed to look for`);
    for (const l of leak.leaksIn({ files: [pdf] }, tokens)) problems.push(`${where}: ${l.where} gives away "${l.token}"`);
  }
  await checkPdf(pdf, where, data, dataAlts, band);
  fs.rmSync(pdf, { force: true }); fs.rmSync(path.join(blind ? keys : work, `${stem}.ground-truth.json`), { force: true });
  // each companion a notice renders with (companions.js), judged as a document of its own with its own data and band;
  // blind, it must give away nothing of the notice's scenario either
  for (const [i, role] of scenarioRoles(type, loadScenario(type, scenario)).entries()) {
    const cid = blind ? blindCompanionId(SCAN_SALT, bid, role) : null; const cStem = blind ? cid : `${stem}.${role}`; const cPdf = path.join(work, `${cStem}.pdf`); rendered++;
    const cd = (s) => generateData({ type, scenario, seed: s }).companions[i];
    const ctype = cd(gen).type; const cWhere = blind ? `${ctype} (${type} ${role})/${scenario} blind ${cid}` : `${ctype} (${type} ${role})/${scenario} seed ${seed}`;
    if (blind) for (const l of leak.leaksIn({ files: [cPdf] }, tokens)) problems.push(`${cWhere}: ${l.where} gives away "${l.token}"`);
    await checkPdf(cPdf, cWhere, cd(gen).data, ['-alt', '-alt2', '-alt3'].map((x) => cd(gen + x).data), blind ? cid : `${ctype} ${scenario} seed ${seed}`);
    fs.rmSync(cPdf, { force: true }); fs.rmSync(path.join(blind ? keys : work, `${cStem}.ground-truth.json`), { force: true });
  }
}
// every scenario for each seed, then every layout variant id once (on the scenarios in turn, seed scan-v), so the
// printed text of every label set and continuation rule is judged; the count is checked against that formula
// the list (scripts/lib/rendered-plan.js), checked against its formula: scenarios x seeds + variant ids + blind documents
const jobs = scanJobs({ seeds, variants, blind: blindPass, only });
let expected = 0;
for (const type of Object.keys(RENDERERS)) {
  if (only && type !== only) continue;
  const scen = listScenarios(type).length; const ids = variantIds(type).length;
  expected += scen * seeds + (variants === 'all' ? ids : 0) + (blindPass === 'all' ? Math.max(scen, ids) : 0) + (PAIRED_TYPES.includes(type) ? scen : 0);
}
if (jobs.length !== expected) problems.push(`scan-rendered: ${jobs.length} documents listed, ${expected} by the formula (scenarios x seeds + variant ids + blind documents + scenarios with a statement)`);
const mine = part ? partOf(jobs, part.i, part.n) : jobs;
const started = Date.now();
for (const j of mine) await scanOne(j.type, j.scenario, j.seed, { id: j.id, blind: j.blind, bill: j.bill ?? null });
const took = (Date.now() - started) / 1000;
if (part) {
  console.log(`scan-rendered: part ${part.i}/${part.n}: ${mine.length} of ${jobs.length} documents in ${took.toFixed(0)} s (${(took / Math.max(1, mine.length)).toFixed(1)} s each; planned ${DOC_SECONDS})`);
  if (partTooSlow(took, mine.length)) console.log(`scan-rendered: note: part ${part.i}/${part.n} took ${took.toFixed(0)} s, over ${(mine.length * DOC_SECONDS * DRIFT.factor).toFixed(0)} s (${mine.length} documents at ${DOC_SECONDS} s, times ${DRIFT.factor})`);
}
fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(keys, { recursive: true, force: true });
if (problems.length) { console.error([...new Set(problems)].join('\n')); console.error(`\n${problems.length} problem(s) in ${rendered} rendered documents`); process.exit(1); }
if (!rendered) { console.error('scan-rendered: the options select no documents, so nothing was scanned'); process.exit(1); }
console.log(`scan-rendered: ok (${rendered} documents${part ? `, part ${part.i}/${part.n} of ${jobs.length}` : ''}, ${seeds} seed(s) per scenario, every layout variant id once${blindPass === 'all' ? ', every scenario and variant id blind' : ''}, every scenario of a type with statements with its statement)`);
