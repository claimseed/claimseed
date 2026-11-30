// verifyFromSeed's document: on an existing type eob is its own document (also when omitted) and bill the provider's
// statement, with results the same as before notice types existed; on a notice type, notice is its own document and a
// companion is named by its role. Any other value is refused with a fixed message that carries no caller value, before
// anything is generated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyFromSeed, scoreExtraction } from '../src/verify.js';
import { generateData, generatePair } from '../src/generate/index.js';
import { PAIR_STRINGS } from '../src/generate/provider-statement.js';
import { COMPANION_ROLES, rolesOf } from '../src/companions.js';

const report = (key) => ({ errors: key.errors.slice(0, 1).map((e) => ({ kind: e.kind, fieldRef: e.fieldRef })), fields: Object.fromEntries(Object.entries(key.documents[0].fields).slice(0, 5)) });
const OLD = PAIR_STRINGS.messages.verifyDocument.replace('{who}', 'verify');
const fixedNew = (type) => PAIR_STRINGS.messages.verifyCompanion.replace('{who}', 'verify').replace('{roles}', ['notice', ...rolesOf(type)].join(', '));

test('existing types: eob and an omitted document score the type\'s own key, bill the statement, as before', () => {
  for (const [type, scenario] of [['msn', 'duplicate-beside-repeat-visit'], ['ppo-eob', 'baseline-clean'], ['hmo-eob', 'baseline-clean'], ['commercial-eob', 'baseline-clean'], ['itemized-bill', 'baseline-clean']]) {
    const seed = 'vd-1'; const own = generateData({ type, scenario, seed }).groundTruth; const output = report(own);
    const want = JSON.stringify(scoreExtraction(own, output));
    assert.equal(JSON.stringify(verifyFromSeed({ type, scenario, seed, output })), want, `${type} omitted`);
    assert.equal(JSON.stringify(verifyFromSeed({ type, scenario, seed, output, document: 'eob' })), want, `${type} eob`);
    if (['ppo-eob', 'hmo-eob', 'commercial-eob'].includes(type)) {
      const st = generatePair({ type, scenario, seed, bill: 'over-owed', orClean: false, who: 'verify' }).statement.groundTruth;
      assert.equal(JSON.stringify(verifyFromSeed({ type, scenario, seed, output: report(st), document: 'bill', bill: 'over-owed' })), JSON.stringify(scoreExtraction(st, report(st))), `${type} bill`);
    }
  }
});

test('notice, a role or any other value on an existing type is refused with the fixed message', () => {
  for (const document of ['notice', 'msn', 'EOB', 'xyzzy-secret-7731', null, 1, {}]) {
    assert.throws(() => verifyFromSeed({ type: 'msn', scenario: 'baseline-clean', seed: 's', output: { errors: [] }, document }), (e) => e.message === OLD, String(document));
  }
});

test('a notice type: notice or one of its roles names a document; any other value is refused before anything is generated', () => {
  for (const type of Object.keys(COMPANION_ROLES)) {
    const others = ['eob', 'msn', 'bill', 'xyzzy-secret-7731', 'constructor'].filter((d) => !rolesOf(type).includes(d));
    for (const document of others) assert.throws(() => verifyFromSeed({ type, scenario: 'no-such-scenario', seed: 's', output: { errors: [] }, document }), (e) => e.message === fixedNew(type) && !e.message.includes('xyzzy'), `${type} ${document}`);
    // accepted: the document check passes, and only then does the missing scenario stop it
    for (const document of [undefined, 'notice', ...rolesOf(type)]) assert.throws(() => verifyFromSeed({ type, scenario: 'no-such-scenario', seed: 's', output: { errors: [] }, document }), /scenario not found/, `${type} ${document}`);
  }
});
