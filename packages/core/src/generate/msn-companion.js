// msn-companion.js — the lines of an MSN that accompanies an advance notice (an ABN): the billing code's modifiers,
// the line's outcome under that notice, and the coverage-denial entries the MSN type keys for them.
//   ga-denied  GA (therapy: GP GA): denied, the patient liable for the charge (notice given)
//   ga-paid    GA: adjudicated as any covered line
//   gz         GZ (therapy: GP GZ): denied, the patient liable for nothing (no valid notice)
//   gy         GY GX: a service Medicare never covers, denied, the patient liable for the charge (voluntary notice)
// The outcomes are marked on the encounters before adjudication, so a denied line takes no deductible.
import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';
import { service } from './encounter.js';

const RULES = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data/msn/companion.json'), 'utf-8')).rules;

export const OUTCOMES = ['ga-denied', 'ga-paid', 'gz', 'gy'];
const MODIFIERS = { 'ga-denied': ['GA'], 'ga-paid': ['GA'], gz: ['GZ'], gy: ['GY', 'GX'] };
const LIABLE = { 'ga-denied': true, gz: false, gy: true };
const bad = (what) => Object.assign(new Error(`msn companion: ${what}`), { code: 'COMPANION' });

// marks: [{ claim, line, outcome }], one per line at most. A therapy line is only ever denied (GP with GA or GZ); GY
// goes only on a service Medicare never covers, and such a service takes no other outcome.
export function markOutcomes(encounters, marks) {
  const seen = new Set();
  for (const { claim, line, outcome } of marks) {
    const l = encounters[claim]?.lines?.[line];
    if (!l) throw bad('no such line');
    if (!OUTCOMES.includes(outcome)) throw bad('unknown outcome');
    if (seen.has(`${claim}:${line}`)) throw bad('line marked twice'); seen.add(`${claim}:${line}`);
    const svc = service(l.code); const never = svc.allowed === null;
    if ((outcome === 'gy') !== never) throw bad('GY: non-covered only');
    const therapy = svc.category === 'therapy';
    if (therapy && !['ga-denied', 'gz'].includes(outcome)) throw bad('therapy: GA or GZ only');
    l.modifiers = therapy ? ['GP', ...MODIFIERS[outcome]] : [...MODIFIERS[outcome]];
    l.outcome = outcome;
    if (outcome in LIABLE) l.preDenied = { liable: LIABLE[outcome] };
  }
  return encounters;
}

// The MSN type's own entries for the marked lines: a correct written-notice denial (ga-denied, gy) is a
// coverage-denial at info, as deny-line keys one; GZ and paid lines carry nothing.
export function outcomeEntries(adjudicated) {
  const out = [];
  adjudicated.claims.forEach((c, i) => c.lines.forEach((l, j) => {
    if (RULES[l.outcome]) out.push({ kind: 'coverage-denial', lineRef: `claims[${i}].lines[${j}]`, expected: null, actual: l.charged, delta: null, severity: 'info', rule: RULES[l.outcome] });
  }));
  return out;
}
