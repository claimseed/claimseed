#!/usr/bin/env node
// check-release-ready.js — refuses a release while any committed price or commercial datum is unverified, any scenario
// is engine-test only, or what ships (the npm package's files, the image's allowlist) misses a layout's data, a data
// file or a template.
import fs from 'fs'; import path from 'path';
import { repoRoot } from './lib/repo-root.js';
import { isMain as runAsScript } from './lib/is-main.js';
import { clasProblems } from '../src/generate/commercial/household.js';
// run as a script (not imported by a test)
const isMain = runAsScript(import.meta.url);
const ROOT = repoRoot();
const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/core/reference-data/service-catalog.json'), 'utf-8'));
const unverified = cat.services.filter((s) => !s.verified).map((s) => s.code);
const params = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/core/reference-data/cms-annual-parameters.json'), 'utf-8'));
const unverifiedYears = Object.entries(params.years).filter(([, v]) => !v.verified).map(([y]) => y);
let bad = 0;
if (unverified.length) { console.error(`unverified prices for: ${unverified.join(', ')} — run scripts/fetch-reference-data.js`); bad++; }
if (unverifiedYears.length) { console.error(`unverified annual parameters: ${unverifiedYears.join(', ')}`); bad++; }
// the commercial data: every price, every preventive basis's date and every place's county checked before a release,
// and no place in a county on the CLAS list (dir: the commercial reference-data folder)
export function commercialDataProblems(dir = path.join(ROOT, 'packages/core/reference-data/commercial')) {
  const com = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'));
  const places = com('places.json');
  const unverified = [...new Set([
    ...com('service-catalog.json').services.flatMap((s) => [...(s.medicare.verified === true ? [] : [`${s.id} price`]), ...(s.preventive || []).filter((x) => x.list && x.verified !== true).map((x) => `${x.list} date`)]),
    ...places.places.filter((p) => p.countyVerified !== true).map((p) => `${p.city} county`),
  ])];
  const clas = clasProblems(places.places, places.clas);
  return [...(unverified.length ? [`unverified commercial data: ${unverified.join('; ')}`] : []), ...(clas.length ? [`commercial places the plans may not use: ${clas.join('; ')}`] : [])];
}
for (const m of commercialDataProblems()) { console.error(m); bad++; }
// Every value the generators take from the public record carries `verified` where it is kept: any object in a
// reference-data file that has a `verified` key must hold `verified: true`, and each year of the federal holidays
// names its source and the date it was read (dir: the reference-data folder)
export function verifiedValueProblems(dir = path.join(ROOT, 'packages/core/reference-data')) {
  const out = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.json') ? [path.join(d, e.name)] : []));
  for (const f of walk(dir)) {
    const rel = path.relative(dir, f);
    const visit = (v, at) => {
      if (Array.isArray(v)) { v.forEach((x, i) => visit(x, `${at}[${i}]`)); return; }
      if (!v || typeof v !== 'object') return;
      if (Object.prototype.hasOwnProperty.call(v, 'verified') && v.verified !== true) out.push(`unverified value in ${rel}: ${at || '(top)'}`);
      for (const [k, x] of Object.entries(v)) visit(x, at ? `${at}.${k}` : k);
    };
    visit(JSON.parse(fs.readFileSync(f, 'utf-8')), '');
  }
  const hol = path.join(dir, 'federal-holidays.json');
  if (fs.existsSync(hol)) for (const [y, v] of Object.entries(JSON.parse(fs.readFileSync(hol, 'utf-8')).years)) {
    if (!Array.isArray(v.source) || !v.source.length || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(v.asOf)) || v.verified !== true) out.push(`federal holidays ${y}: source, asOf and verified required`);
  }
  return out;
}
for (const m of verifiedValueProblems()) { console.error(m); bad++; }
for (const type of fs.readdirSync(path.join(ROOT, 'packages/core/scenarios'))) for (const f of fs.readdirSync(path.join(ROOT, 'packages/core/scenarios', type))) {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages/core/scenarios', type, f), 'utf-8'));
  if (s.status === 'engine-test') { console.error(`engine-test scenario still present: ${type}/${f}`); bad++; }
}
// What ships, as a class: every layout's data folder, and every top-level data file the source names, is in the core
// package's `files` and in the image's allowlist (.dockerignore), and every core entry of `files` is in the allowlist.
export function packagingProblems({ files, dockerignore, types, dataFiles }) {
  const allow = new Set(dockerignore.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('!packages/core/')).map((l) => l.slice('!packages/core/'.length)));
  const out = [];
  for (const t of types) { if (!files.includes(`data/${t}`)) out.push(`data/${t} is not in the core package's files`); if (!allow.has(`data/${t}`)) out.push(`data/${t} is not in .dockerignore's allowlist`); }
  for (const f of dataFiles) { if (!files.includes(`data/${f}`)) out.push(`data/${f} is not in the core package's files`); if (!allow.has(`data/${f}`)) out.push(`data/${f} is not in .dockerignore's allowlist`); }
  for (const f of files) if (!allow.has(f)) out.push(`${f} ships in the npm package but not in the image (.dockerignore)`);
  return out;
}
// The release workflow: npm publishes by trusted publishing (no token of any kind), and nothing takes the `latest` tag
// (the image's, or npm's dist-tag) except in the `latest)` arm of a case on is-highest-version.js's answer, read in the
// same step from this release's version and every v-tag (`d="$(node .../is-highest-version.js "$v" $(git tag -l 'v[0-9]*'))"
// || exit 1`, then `case "$d" in latest) ... *) exit 1 ;; esac`).
// Every npm publish carries `--tag "$tag"`, so none falls back to npm's default of latest.
const LATEST = [/:\s*['"]?latest\b/g, /=\s*['"]?latest\b/g, /--tag\s+['"]?latest\b/g, /\bdist-tag\s+add\b[^#\n]*\blatest\b/g];
export function releaseWorkflowProblems(text) {
  const out = [];
  for (const [re, what] of [[/NODE_AUTH_TOKEN/, 'NODE_AUTH_TOKEN'], [/_auth(Token)?\b/, 'an npm _auth setting'], [/npmrc|userconfig/i, 'an npm config file'], [/npm_config_\w*(auth|token)/i, 'an npm auth setting'], [/\bsecrets\b(?!\.GITHUB_TOKEN\b)/, 'a secret other than GITHUB_TOKEN']])
    if (re.test(text)) out.push(`release.yml names ${what}; publishing uses trusted publishing only`);
  const lines = text.split('\n');
  const code = (l) => !/^\s*#/.test(l);
  // a step starts at a list item with a key (- name:, - run:, - uses:, ...); a steps: list or a job ends the walk too
  const stepStart = (i) => { let k = i; while (k > 0 && !/^\s*- [\w-]+:/.test(lines[k]) && !/^\s*steps:\s*$/.test(lines[k]) && !/^ {2}[\w-]+:\s*$/.test(lines[k])) k--; return k; };
  lines.forEach((l, i) => {
    if (!code(l)) return;
    if (/\bnpm\b.*\bpublish\b/.test(l) && !/--tag "\$tag"/.test(l)) out.push(`release.yml line ${i + 1}: npm publish without --tag "$tag"`);
    const hits = LATEST.flatMap((re) => [...l.matchAll(re)].map((m) => m.index));
    if (!hits.length) return;
    // the arms of a case on a variable: every hit must sit in a latest) arm (up to its ;;), with a *) exit 1 arm present
    const c = /\bcase "\$(\w+)" in\b/.exec(l);
    // an arm whose whole pattern is latest: right after `in` or after the previous arm's ;; (never hold|latest)
    const arms = []; if (c) for (const m of l.matchAll(/(?:\bin\s+|;;\s*)latest\)/g)) { const e = l.indexOf(';;', m.index + m[0].length); arms.push([m.index + m[0].length, e < 0 ? l.length : e]); }
    const inArm = hits.every((h) => arms.some(([a, b]) => h >= a && h < b));
    const decided = c && /\*\)\s*exit 1\b/.test(l) && lines.slice(stepStart(i), i).some((x) => code(x)
      && new RegExp(`\\b${c[1]}="\\$\\(node \\S*is-highest-version\\.js "(?:\\$v|\\$\\{GITHUB_REF_NAME#v\\})" \\$\\(git tag -l 'v\\[0-9\\]\\*'\\)\\)" \\|\\| exit 1$`).test(x.trim()));
    if (!inArm || !decided) out.push(`release.yml line ${i + 1}: latest is set without is-highest-version.js's answer (a latest) arm of a case on it, read in the same step)`);
  });
  return out;
}
// the CI and release workflows' rules (scripts/lib/workflow-rules.js), re-exported for the tests
export { workflowProblems, workflowJobs, lexWorkflow, workflowSha256, WORKFLOW_SHA256, folderProblems } from './lib/workflow-rules.js';
import { workflowProblems, folderProblems } from './lib/workflow-rules.js';
// the top-level data files (packages/core/data/<name>) whose names appear as string literals in the source
export function dataFilesNamed(core) {
  const names = fs.readdirSync(path.join(core, 'data'), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  const src = walk(path.join(core, 'src')).map((f) => fs.readFileSync(f, 'utf-8')).join('\n');
  return names.filter((n) => new RegExp(`['"\`/]${n.replace(/[.]/g, '\\.')}['"\`]`).test(src));
}
if (!isMain) { /* imported by a test: the checks below run only as a script */ } else {
{
  const core = path.join(ROOT, 'packages/core');
  let RENDERERS = {}; let COMPANION_RENDERERS = {};
  try { ({ RENDERERS, COMPANION_RENDERERS } = await import('../src/layouts.js')); } catch (e) { console.error(`the layouts do not load from this checkout: ${String(e.message).split('\n')[0]}`); bad++; }
  const pkg = JSON.parse(fs.readFileSync(path.join(core, 'package.json'), 'utf-8'));
  for (const m of releaseWorkflowProblems(fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf-8'))) { console.error(m); bad++; }
  { const dir = path.join(ROOT, '.github/workflows'); const names = fs.readdirSync(dir).sort();
    for (const m of folderProblems(names)) { console.error(m); bad++; }
    const wf = (f) => fs.readFileSync(path.join(dir, f), 'utf-8'); for (const m of workflowProblems({ ci: wf('ci.yml'), tests: wf('tests.yml'), release: wf('release.yml') })) { console.error(m); bad++; } }
  for (const m of packagingProblems({ files: pkg.files, dockerignore: fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf-8'), types: [...new Set([...Object.keys(RENDERERS), ...Object.keys(COMPANION_RENDERERS)])], dataFiles: dataFilesNamed(core) })) { console.error(m); bad++; }
}
// The package as npm would publish it must load, generate every document type and an 835, and print every template
// part (capture mode, no browser) of every type and of one layout variant per varied type: pack it, unpack it beside
// the installed dependencies, and import it from there, so a data file or template left out of `files` fails here.
{
  const { execFileSync } = await import('child_process'); const os = await import('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-pack-'));
  try {
    const out = execFileSync('npm', ['pack', '--json', '--pack-destination', tmp], { cwd: path.join(ROOT, 'packages/core'), encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
    const tgz = path.join(tmp, JSON.parse(out)[0].filename);
    execFileSync('tar', ['-xzf', tgz, '-C', tmp]);
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'package', 'node_modules'), 'dir');
    const script = `const m = await import(${JSON.stringify(path.join(tmp, 'package/src/index.js'))});
const { printHooks } = await import(${JSON.stringify(path.join(tmp, 'package/src/browser.js'))});
const fs = await import('fs'); const os = await import('os'); const path = await import('path');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claimseed-pack-render-')); console.log = () => {};
printHooks.capture = () => {};
try {
  for (const type of Object.keys(m.RENDERERS)) for (const layoutVariant of [null, m.variantIds(type)[0] || null]) {
    const scenario = m.listScenarios(type).includes('baseline-clean') ? 'baseline-clean' : m.listScenarios(type)[0];   // a notice type has no baseline
    const { data } = m.generateData({ type, scenario, seed: 'pack', layoutVariant });
    const stock = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(tmp, 'package/data'))} + '/' + type + '/stock-content.json', 'utf-8'));
    await m.RENDERERS[type](data, stock, work, { title: 't', band: 'b' });
  }
  // the companion-only self-pay statement, from a claim of its own
  const L = await import(${JSON.stringify(path.join(tmp, 'package/src/layouts.js'))}); const S = await import(${JSON.stringify(path.join(tmp, 'package/src/generate/self-pay-statement.js'))});
  const claim = { patient: { name: 'p', dob: '1960-01-02' }, provider: { name: 'n', npi: '9000000003', tin: '00-0000000', addressLines: ['a', 'b'], phone: '602-555-0100' }, accountNumber: '9900000000', dateOfService: '2026-06-01', lines: [{ code: '99213', description: 'd', units: 1, charge: 100 }] };
  const sps = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(tmp, 'package/data'))} + '/self-pay-statement/stock-content.json', 'utf-8'));
  await L.COMPANION_RENDERERS['self-pay-statement'](S.assembleSelfPayStatement({ rng: () => 0.5, claim }), sps, work, { title: 't', band: 'b' });
} finally { printHooks.capture = null; fs.rmSync(work, { recursive: true, force: true }); }
for (const type of m.REMITTANCE_TYPES) await m.remittanceFor({ type, scenario: 'baseline-clean', seed: 'pack' });`;
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) { console.error(`the packed @claimseed/core does not load: ${String(e.stderr || e.message).split('\n').find((l) => /Error|ENOENT/.test(l)) || e.message}`); bad++; }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
process.exit(bad ? 1 : 0);
}
