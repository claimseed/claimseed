#!/usr/bin/env node
// claimseed engine CLI (installed as claimseed-core)
//   claimseed-core list [type]
//   claimseed-core generate <type> <scenario> --seed S          -> JSON on stdout (data + groundTruth)
//   claimseed-core render <type> <scenario> --seed S --out DIR  -> PDF + <name>.ground-truth.json
//        [--degrade scan|fax|photo|low-res]                    -> a degraded copy instead: image-only PDF, answer key, page images
//        [--also 835]                                          -> also the X12 835 remittance of the same claims (<name>.835)
//        [--also bill [--bill VARIANT]]                        -> also the provider's statement of one claim of an EOB (<name>.bill.pdf)
//        [--layout-variant ID|seeded|all]                      -> a layout variant (itemized-bill, ppo-eob, hmo-eob): <name>.<id>.pdf
//        [--blind-keys KEYDIR [--blind-salt SALT]]            -> a blind document: <id>.pdf in DIR, its answer key in KEYDIR
//   claimseed-core batch --types T1,T2 [--scenarios all|S1,S2] [--seeds N] [--seed-prefix P] [--degrade PRESET] [--also 835|bill|835,bill [--bill VARIANT]] --out DIR
//                                                              -> PDFs, answer keys and manifest.jsonl in DIR
//        [--blind-keys KEYDIR [--blind-salt SALT]]            -> a blind set: <id>.pdf in DIR, answer keys and manifest in KEYDIR
//   claimseed-core batch --set NAME --out DIR --blind-keys KEYDIR [--blind-salt SALT]
//                                                              -> a published set (set.js): every document fixed by the set file
//   claimseed-core verify --answer-key FILE --output FILE      -> score one extractor output (JSON on stdout)
//   claimseed-core verify <type> <scenario> --seed S --output FILE   (answer key rebuilt from the seed)
//   claimseed-core verify --manifest DIR/manifest.jsonl --outputs DIR2
//                                                              -> score <name>.json in DIR2 for every document
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { generateData, listScenarios } from './generate/index.js';
import { readRegularFile } from './safe-read.js';
import { VARIANT_STRINGS, checkVariantOption, variantIds } from './variants.js';
const VARIANT_MESSAGES = VARIANT_STRINGS.messages;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SEED = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// Each command's options and how many plain arguments it takes. Everything on the command line is read before anything
// runs: an unknown option, the --name=value form, an option given twice, an extra argument and an option without a value
// (missing, empty or another option) are refused with exit 2, so a typo or an unset variable in a wrapper script cannot
// quietly fall back to a default (a clean copy instead of a degraded one, the current folder for --out). No message
// repeats what was typed.
const COMMANDS = {
  list: { positional: 1, options: [] },
  generate: { positional: 2, options: ['seed', 'layout-variant', 'insurer'] },
  render: { positional: 2, options: ['seed', 'out', 'degrade', 'also', 'bill', 'layout-variant', 'blind-keys', 'blind-salt', 'insurer'] },
  batch: { positional: 0, options: ['types', 'scenarios', 'seeds', 'seed-prefix', 'degrade', 'also', 'bill', 'out', 'layout-variant', 'blind-keys', 'blind-salt', 'set'] },
  verify: { positional: 2, options: ['answer-key', 'output', 'seed', 'manifest', 'outputs', 'layout-variant', 'insurer'] },
};
function refuse(message) { console.error(message); process.exit(2); }
function parseArgs(cmd, rest) {
  const spec = COMMANDS[cmd]; const positional = []; const values = new Map();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) { positional.push(a); if (positional.length > spec.positional) refuse(`${cmd}: too many arguments`); continue; }
    const name = a.slice(2);
    if (!spec.options.includes(name)) {
      const eq = name.indexOf('=');
      if (eq > 0 && spec.options.includes(name.slice(0, eq))) refuse(`--${name.slice(0, eq)} takes its value in the next argument, not after an equals sign`);
      refuse(spec.options.length ? `${cmd}: unknown option; the options are ${spec.options.map((o) => `--${o}`).join(', ')}` : `${cmd}: unknown option; this command takes no options`);
    }
    if (values.has(name)) refuse(name === 'layout-variant' ? VARIANT_MESSAGES.variantRepeated : `--${name} may be given only once`);
    const v = rest[i + 1];
    if (v === undefined || v === '' || v.startsWith('--')) refuse(name === 'layout-variant' ? VARIANT_MESSAGES.variantEmpty : `--${name} needs a value`);
    values.set(name, v); i++;
  }
  return { positional, values };
}
const [cmd, ...rest] = args;
const parsed = Object.hasOwn(COMMANDS, cmd) ? parseArgs(cmd, rest) : { positional: [], values: new Map() };
function flag(name, dflt) { return parsed.values.has(name) ? parsed.values.get(name) : dflt; }
function mustMatch(v, re, what) { if (typeof v !== 'string' || !re.test(v)) { console.error(`${what} must match ${re}`); process.exit(2); } }
const MAX_JSON = 10 * 2 ** 20;
const why = (e) => (e.code === 'NOT_REGULAR' ? 'not a regular file (a link, a folder or a special file)' : e.code === 'TOO_LARGE' ? `over ${MAX_JSON / 2 ** 20} MB`
  : e.code === 'ENOENT' ? 'missing' : `unreadable (${e.code || 'error'})`);
// a file named on the command line: links are followed (it is the caller's own path), special files and big files refused
function readJson(file, what) {
  let bytes;
  try { bytes = readRegularFile(file, MAX_JSON, { follow: true }); } catch (e) { console.error(`${what} is ${why(e)}`); process.exit(2); }
  try { return JSON.parse(bytes.toString('utf-8')); } catch { console.error(`${what} is not valid JSON`); process.exit(2); }
}
// one report of a set: named by the manifest, so a link is not followed; an unreadable report is listed as invalid,
// like one of the wrong shape, and the rest of the set is scored. Only a report that is not there counts as missing
// (a file holding JSON null is a report of the wrong shape).
const MISSING = Symbol('missing report');
function readReport(file) {
  let bytes;
  try { bytes = readRegularFile(file, MAX_JSON); } catch (e) { if (e.code === 'ENOENT') return MISSING; throw Object.assign(new Error(`extractor output: ${why(e)}`), { code: 'EXTRACTOR_OUTPUT' }); }
  try { return JSON.parse(bytes.toString('utf-8')); } catch { throw Object.assign(new Error('extractor output: not valid JSON'), { code: 'EXTRACTOR_OUTPUT' }); }
}
const [type, scenario] = parsed.positional;
// --layout-variant: checked against the type's published ids before anything is made; refusals repeat nothing typed
function variantFlag(types, { allowAll = false } = {}) {
  const v = flag('layout-variant', null); if (v === null) return null;
  if (types.includes('msn') && types.length > 1 && (v === 'seeded' || v === 'all')) refuse(VARIANT_MESSAGES.variantSeededAll);
  try { for (const t of types) checkVariantOption(t, v, { allowAll }); } catch (e) { if (e.code === 'LAYOUT_VARIANT') refuse(e.message); throw e; }
  return v;
}
// --blind-keys DIR (and --blind-salt to make a set again): checked before anything is made; the salt is never echoed
async function blindFlags() {
  const keys = flag('blind-keys', null); const salt = flag('blind-salt', null);
  const { BLIND_SALT, BLIND_STRINGS } = await import('./index.js');
  if (keys === null) { if (salt !== null) refuse(BLIND_STRINGS.cli.saltNeedsKeys); return { blind: false, keysDir: null }; }
  if (salt !== null && !BLIND_SALT.test(salt)) refuse(BLIND_STRINGS.cli.saltFormat);
  return { blind: salt === null ? true : { salt }, keysDir: path.resolve(keys) };
}
// --also: a closed list (835, bill, or 835,bill), checked before anything is generated; an 835 only for the document
// types that have one
async function alsoFlag(types) {
  const also = flag('also', null); if (also === null) return null;
  const { ALSO, REMITTANCE_TYPES } = await import('./index.js');
  const list = also.split(',');
  if (list.length === 1 && !ALSO.includes(also)) { console.error(`--also must be one of ${ALSO.join(', ')}`); process.exit(2); }
  if (list.length > ALSO.length || !list.every((a) => ALSO.includes(a)) || new Set(list).size !== list.length) { const { pairMessage } = await import('./generate/provider-statement.js'); refuse(pairMessage('alsoList', '--also')); }
  if (list.includes('835') && types.some((t) => !REMITTANCE_TYPES.includes(t))) { console.error(`--also 835 is for ${REMITTANCE_TYPES.join(', ')} only`); process.exit(2); }
  return list.length === 1 ? list[0] : list;
}

async function main() {
  const SET_USAGE = (await import('./set.js')).SET_STRINGS.usageSet;
  if (cmd === 'list') {
    if (type) mustMatch(type, SLUG, 'type');
    const types = type ? [type] : fs.readdirSync(path.resolve(__dirname, '../scenarios')).filter((t) => SLUG.test(t));
    for (const t of types) for (const s of listScenarios(t)) console.log(`${t}/${s}`);
    return;
  }
  if (cmd === 'generate' || cmd === 'render') { mustMatch(type, SLUG, 'type'); mustMatch(scenario, SLUG, 'scenario'); mustMatch(flag('seed', 'claimseed'), SEED, 'seed'); }
  if (cmd === 'generate') {
    const { checkInsurer } = await import('./generate/commercial-eob.js'); const ins = checkInsurer({ type, insurer: flag('insurer', null) }, 'generate');
    const out = generateData({ type, scenario, seed: flag('seed', 'claimseed'), layoutVariant: variantFlag([type]), ...(ins ? { overrides: { insurer: ins } } : {}) });
    process.stdout.write(JSON.stringify(out, null, 2)); return;
  }
  if (cmd === 'render') {
    const seed = flag('seed', 'claimseed'); const outDir = path.resolve(flag('out', 'output'));
    const degrade = flag('degrade', null);
    if (degrade !== null) { const { PRESETS } = await import('./degrade.js'); if (!PRESETS.includes(degrade)) { console.error(`--degrade must be one of ${PRESETS.join(', ')}`); process.exit(2); } }
    const also = await alsoFlag([type]);
    const lv = variantFlag([type], { allowAll: true });
    const { blind, keysDir } = await blindFlags();
    // one salt for every document of this command, so --layout-variant all makes one blind set
    const set = blind === true ? { salt: (await import('crypto')).randomBytes(16).toString('hex') } : blind;
    const { BLIND_STRINGS } = await import('./index.js');
    const wroteBlind = (pdf, bytes) => BLIND_STRINGS.cli.wroteBlind.replace('{pdf}', pdf).replace('{bytes}', bytes).replace('{dir}', keysDir);
    const variants = lv === 'all' ? variantIds(type) : [lv];   // all: one document per published id, the same data
    for (const layoutVariant of variants) {
      if (degrade !== null) {
        const { renderDegraded } = await import('./degrade.js');
        const r = await renderDegraded({ type, scenario, seed, preset: degrade, outDir, also, bill: flag('bill', null), layoutVariant, blind: set, keysDir, insurer: flag('insurer', null) });
        console.log(blind ? wroteBlind(r.pdf, r.bytes.length) : `wrote ${r.pdf} (${r.bytes.length} bytes), its ground truth${r.remittance !== null ? ', its 835' : ''} and ${r.images.length} page image(s)`);
        if (r.bill) console.log(blind ? wroteBlind(r.bill.pdf, r.bill.bytes.length) : `wrote ${r.bill.pdf} (${r.bill.bytes.length} bytes), its ground truth and ${r.bill.images.length} page image(s)`);
        for (const c of r.companions || []) console.log(blind ? wroteBlind(c.pdf, c.bytes.length) : `wrote ${c.pdf} (${c.bytes.length} bytes), its ground truth and ${c.images.length} page image(s)`);
        continue;
      }
      const { render } = await import('./index.js');
      const { pdf, bytes, bill, companions = [] } = await render({ type, scenario, seed, outDir, also, bill: flag('bill', null), layoutVariant, blind: set, keysDir, insurer: flag('insurer', null) });
      const with835 = also === '835' || (Array.isArray(also) && also.includes('835'));
      console.log(blind ? wroteBlind(pdf, bytes.length) : `wrote ${pdf} (${bytes.length} bytes) and ground truth${with835 ? ' and its 835' : ''}`);
      if (bill) console.log(blind ? wroteBlind(bill.pdf, bill.bytes.length) : `wrote ${bill.pdf} (${bill.bytes.length} bytes) and ground truth`);
      for (const c of companions) console.log(blind ? wroteBlind(c.pdf, c.bytes.length) : `wrote ${c.pdf} (${c.bytes.length} bytes) and ground truth`);
    }
    return;
  }
  if (cmd === 'batch' && parsed.values.has('set')) {
    // a published set fixes every document: the other batch options are refused, a set is always blind, and an
    // unknown name is refused before anything is made; no message repeats what was typed
    const { SET_NAMES, SET_STRINGS } = await import('./set.js');
    const M = SET_STRINGS.messages;
    if (['types', 'scenarios', 'seeds', 'seed-prefix', 'degrade', 'also', 'bill', 'layout-variant'].some((o) => parsed.values.has(o))) refuse(M.setFixed);
    if (!SET_NAMES.includes(flag('set', null))) refuse(M.setUnknown.replace('{names}', SET_NAMES.join(', ')));
    const out = flag('out', null); if (!out) { console.error('batch needs --out DIR'); process.exit(2); }
    if (!parsed.values.has('blind-keys')) refuse(M.setNeedsKeys);
    const { blind, keysDir } = await blindFlags();
    const { renderBatch } = await import('./batch.js');
    const r = await renderBatch({ set: flag('set', null), outDir: path.resolve(out), blind, keysDir,
      onProgress: (n, of) => { if (n === of || n % 10 === 0) console.log(`batch: ${n} of ${of}`); } });
    console.log(`wrote ${r.count} documents and ${r.manifest}`);
    if (r.draws > 1) { const { drawnMessage } = await import('./set.js'); console.log(drawnMessage(r.draws)); }
    return;
  }
  if (cmd === 'batch') {
    const { renderBatch } = await import('./batch.js');
    const types = String(flag('types', '')).split(',').filter(Boolean);
    const sc = flag('scenarios', 'all'); const seeds = Number(flag('seeds', '10'));
    const out = flag('out', null); if (!out) { console.error('batch needs --out DIR'); process.exit(2); }
    const degrade = flag('degrade', null);
    if (degrade !== null) { const { PRESETS } = await import('./degrade.js'); if (!PRESETS.includes(degrade)) { console.error(`--degrade must be one of ${PRESETS.join(', ')}`); process.exit(2); } }
    const also = await alsoFlag(types);
    const layoutVariant = variantFlag(types, { allowAll: true });
    const { blind, keysDir } = await blindFlags();
    const r = await renderBatch({ types, scenarios: sc === 'all' ? 'all' : sc.split(',').filter(Boolean), seeds, seedPrefix: flag('seed-prefix', 'batch'), outDir: path.resolve(out), degrade, also, bill: flag('bill', null), layoutVariant, blind, keysDir,
      onProgress: (n, of) => { if (n === of || n % 10 === 0) console.log(`batch: ${n} of ${of}`); } });
    console.log(`wrote ${r.count} documents and ${r.manifest}`);
    return;
  }
  if (cmd === 'verify') {
    const { scoreExtraction, verifyFromSeed } = await import('./verify.js');
    const manifest = flag('manifest', null);
    // three forms, each with its own options: an option of another form, or a type and scenario beside an answer key or
    // a manifest, would be ignored, so it is refused
    const form = manifest ? ['--manifest', ['manifest', 'outputs']] : flag('answer-key', null) ? ['--answer-key', ['answer-key', 'output']] : ['a type and scenario', ['seed', 'output', 'layout-variant', 'insurer']];
    for (const name of parsed.values.keys()) if (!form[1].includes(name)) refuse(`verify: --${name} cannot be used with ${form[0]}`);
    if (form[0] !== 'a type and scenario' && parsed.positional.length) refuse('verify: too many arguments');
    if (manifest) {
      const { readManifest } = await import('./batch.js');
      const outputs = flag('outputs', null); if (!outputs) { console.error('verify --manifest needs --outputs DIR'); process.exit(2); }
      const { summarizeSet, checkOutput } = await import('./verify.js');
      const dir = path.dirname(path.resolve(manifest)); const rows = [];
      for (const e of readManifest(manifest)) {
        // score against the answer key saved with the set, as written: a key edited since, one from another set, or a
        // link or special file in its place is refused. The bytes hashed are the bytes parsed.
        let keyBytes;
        try { keyBytes = readRegularFile(path.join(dir, e.groundTruth), MAX_JSON); }
        catch (err) { console.error(`${e.groundTruth} is ${why(err)}; render the set again`); process.exit(1); }
        if (crypto.createHash('sha256').update(keyBytes).digest('hex') !== e.groundTruthSha256) {
          console.error(`${e.groundTruth} does not match its hash in the manifest; render the set again`); process.exit(1);
        }
        let key; try { key = JSON.parse(keyBytes.toString('utf-8')); } catch { console.error(`${e.groundTruth} is not valid JSON`); process.exit(1); }
        const row = { document: e.pdf, type: e.type, degradation: e.degradation ?? null, key };
        let report;
        try { report = readReport(path.join(path.resolve(outputs), e.pdf.replace(/\.pdf$/, '.json'))); }
        catch (err) { rows.push({ ...row, problem: err.message }); continue; }
        if (report === MISSING) { rows.push({ ...row, missing: true }); continue; }
        try { checkOutput(report); rows.push({ ...row, output: report }); }
        catch (err) { if (err.code !== 'EXTRACTOR_OUTPUT') throw err; rows.push({ ...row, problem: err.message }); }
      }
      const summary = summarizeSet(rows);
      process.stdout.write(JSON.stringify(summary, null, 2) + '\n'); return;
    }
    const outFile = flag('output', null); if (!outFile) { console.error('verify needs --output FILE'); process.exit(2); }
    const output = readJson(outFile, 'the extractor output');
    const key = flag('answer-key', null);
    let r;
    if (key) r = scoreExtraction(readJson(key, 'the answer key'), output);
    else { mustMatch(type, SLUG, 'type'); mustMatch(scenario, SLUG, 'scenario'); mustMatch(flag('seed', 'claimseed'), SEED, 'seed'); r = verifyFromSeed({ type, scenario, seed: flag('seed', 'claimseed'), output, layoutVariant: variantFlag([type]), insurer: flag('insurer', null) }); }
    process.stdout.write(JSON.stringify(r, null, 2) + '\n'); return;
  }
  console.error('usage: claimseed-core list [type] | generate <type> <scenario> --seed S | render <type> <scenario> --seed S --out DIR [--degrade PRESET] [--also 835|bill|835,bill [--bill VARIANT]] [--blind-keys KEYDIR [--blind-salt SALT]]\n'
    + '       | batch --types T1,T2 [--scenarios all|S1,S2] [--seeds N] [--seed-prefix P] [--degrade PRESET] [--also 835|bill|835,bill [--bill VARIANT]] [--layout-variant ID|seeded|all] [--blind-keys KEYDIR [--blind-salt SALT]] --out DIR\n'
    + `       ${SET_USAGE}\n`
    + `         --layout-variant ID|seeded|all (render, generate, batch, verify): ${VARIANT_STRINGS.developer.cliUsage}\n`
    + `         ${(await import('./generate/commercial-eob.js')).COMMERCIAL_TEXT.insurerHelp} (render, generate, verify)\n`
    + '       | verify (--answer-key FILE | <type> <scenario> --seed S) --output FILE | verify --manifest FILE --outputs DIR');
  process.exit(2);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
