// companions.js — the documents a notice always renders with. A companion is a document of an existing type (or the
// self-pay provider's statement) built from the notice's own claim; its answer key follows its own type's rules and,
// at schema 1.8, names the notice it accompanies. The notice type owns the scenario: the scenario file names the
// roles of its companions (`companions`), checked here against the type's table.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { makeRng } from './generate/rng.js';

// what the MCP server says about the companions it delivers
export const COMPANION_TEXT = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/companions.json'), 'utf-8'));

export const NOTICE_ROLE = 'notice';
// each notice type's companion roles and the type each role is rendered as (no roles: the notice stands alone)
export const COMPANION_ROLES = Object.freeze({
  'commercial-denial': Object.freeze({ eob: 'commercial-eob' }),
  'ma-denial': Object.freeze({ eob: 'hmo-eob' }),
  abn: Object.freeze({ msn: 'msn' }),
  gfe: Object.freeze({ bill: 'self-pay-statement' }),
  'part-d-eob': Object.freeze({}),
});
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export const rolesOf = (type) => (own(COMPANION_ROLES, type) ? Object.keys(COMPANION_ROLES[type]) : []);
export const companionType = (type, role) => (own(COMPANION_ROLES, type) && own(COMPANION_ROLES[type], role) ? COMPANION_ROLES[type][role] : null);

// The roles a loaded scenario names: a list of the type's roles, each once. Anything else is refused.
export function scenarioRoles(type, sc) {
  if (sc.companions === undefined) return [];
  const roles = rolesOf(type);
  if (!Array.isArray(sc.companions) || sc.companions.some((r) => typeof r !== 'string' || !roles.includes(r)) || new Set(sc.companions).size !== sc.companions.length) throw new Error('scenario: unknown companion role');
  return [...sc.companions];
}

// A companion's own stream: nothing it draws moves the notice's.
export const companionRng = (seed, type, scenario, role) => makeRng(seed, type, scenario, `companion-${role}`);

// A companion's answer key: the key its own type writes, at 1.8, naming its notice (`with` is filled when the two
// are written, as a pair's is). A key that already names a pair or companions is refused: a companion has one notice.
export function asCompanion(groundTruth) {
  if (groundTruth.pair || groundTruth.companions) throw Object.assign(new Error('companion key already linked'), { code: 'COMPANION' });
  const key = structuredClone(groundTruth);
  key.schemaVersion = '1.8';
  key.companions = [{ role: NOTICE_ROLE, with: null }];
  return key;
}

// A batch's parts: each job, then one part per companion role it renders (rolesFn(job)); jobs without roles are
// returned as they are.
export function expandParts(jobs, rolesFn) {
  return jobs.flatMap((job) => [job, ...rolesFn(job).map((role) => ({ ...job, companion: role }))]);
}
// One pairs.jsonl line linking a notice's files to a companion's, by their base names; none without a companion.
export function pairsLine(noticeBase, role, companionBase) {
  if (!role) return null;
  return { [NOTICE_ROLE]: noticeBase, [role]: companionBase };
}
