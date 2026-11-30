// The Part D benefit engine against the worked cases of the 0.9.0 Part D table (r2-table-partd §7, WC1 to WC29),
// written before the engine: each case's inputs and the row it must print, in cents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceFill, stageOf, whatNext, priceChange, PARAMS, PAYER } from '../src/generate/part-d-engine.js';

const row = (x) => ({ you: x.you, plan: x.plan, other: x.other, troop: x.troopAfter });
const fill = (troop, kind, price, opts = {}) => priceFill({ troop, kind, price, ...opts });

test('the 2026 parameters', () => {
  assert.deepEqual([PARAMS.deductible, PARAMS.threshold, PARAMS.share, PARAMS.insulinMonth, PARAMS.lisGeneric, PARAMS.lisOther, PARAMS.discount2, PARAMS.discount3],
    [61500, 210000, 0.25, 3500, 510, 1265, 0.1, 0.2]);
  assert.deepEqual([stageOf(0), stageOf(61499), stageOf(61500), stageOf(209999), stageOf(210000)], [1, 1, 2, 2, 3], 'Stage 2 from $615.00, Stage 3 from $2,100.00');
});

test('generics: Stage 1 in full, Stage 2 at 25%, Stage 3 at $0, and no fill straddles a boundary (WC1 to WC5, WC21)', () => {
  assert.deepEqual(row(fill(12000, 'generic', 8400)), { you: 8400, plan: 0, other: 0, troop: 20400 }, 'WC1');
  assert.deepEqual(row(fill(56000, 'generic', 5500)), { you: 5500, plan: 0, other: 0, troop: 61500 }, 'WC2: lands on the deductible');
  assert.throws(() => fill(56000, 'generic', 6000), /straddle/, 'WC2: $60.00 would straddle');
  assert.deepEqual(row(fill(61500, 'generic', 12000)), { you: 3000, plan: 9000, other: 0, troop: 64500 }, 'WC3');
  assert.deepEqual(row(fill(204000, 'generic', 24000)), { you: 6000, plan: 18000, other: 0, troop: 210000 }, 'WC4: lands on the threshold');
  assert.throws(() => fill(204000, 'generic', 24400), /straddle/, 'WC4: $244.00 would straddle');
  assert.deepEqual(row(fill(210000, 'generic', 9600)), { you: 0, plan: 9600, other: 0, troop: 210000 }, 'WC5');
  // WC21: March after $560.00 in January and February: $55.00, $120.00, $200.00
  let t = 56000; const rows = [5500, 12000, 20000].map((p) => { const r = fill(t, 'generic', p); t = r.troopAfter; return r; });
  assert.deepEqual(rows.map((r) => r.you), [5500, 3000, 5000]);
  assert.equal(rows.reduce((s, r) => s + r.plan, 0), 24000); assert.equal(t, 69500); assert.equal(whatNext(stageOf(t), t), 140500, 'WC21: $1,405.00 to go');
});

test('insulin: the lesser of $35 a month and 25%, no deductible, the discount from Stage 2 (WC6 to WC9, WC19, WC22)', () => {
  assert.deepEqual(row(fill(10000, 'insulin', 30000)), { you: 3500, plan: 26500, other: 0, troop: 13500 }, 'WC6');
  assert.deepEqual(row(fill(10000, 'insulin', 10000)), { you: 2500, plan: 7500, other: 0, troop: 12500 }, 'WC7 in Stage 1');
  const w7 = fill(70000, 'insulin', 10000); assert.deepEqual(row(w7), { you: 2500, plan: 6500, other: 1000, troop: 72500 }, 'WC7 in Stage 2'); assert.equal(w7.otherPayer, PAYER.discount);
  assert.deepEqual(row(fill(10000, 'insulin', 60000, { days: 90 })), { you: 10500, plan: 49500, other: 0, troop: 20500 }, 'WC8 (D4)');
  assert.deepEqual(row(fill(210000, 'insulin', 30000)), { you: 0, plan: 24000, other: 6000, troop: 210000 }, 'WC9: 20% in Stage 3');
  assert.deepEqual(row(fill(59000, 'insulin', 10000)), { you: 2500, plan: 7500, other: 0, troop: 61500 }, 'WC19: the deductible met through insulin');
  const w22 = fill(90000, 'insulin', 30000); assert.deepEqual(row(w22), { you: 3500, plan: 23500, other: 3000, troop: 93500 }, 'WC22: the discount does not count');
});

test('zoster vaccine: $0 to the member, the discount from Stage 2 (WC10, WC23)', () => {
  assert.deepEqual(row(fill(15000, 'vaccine', 21000)), { you: 0, plan: 21000, other: 0, troop: 15000 }, 'WC10 (D5)');
  const w23 = fill(90000, 'vaccine', 21000); assert.deepEqual(row(w23), { you: 0, plan: 18900, other: 2100, troop: 90000 }, 'WC23'); assert.equal(w23.otherPayer, PAYER.discount);
});

test('TRICARE and Extra Help (WC11, WC12, WC14, WC15, WC24, WC25)', () => {
  const w11 = fill(90000, 'generic', 16000, { tricare: 2500 });
  assert.deepEqual(row(w11), { you: 1500, plan: 12000, other: 2500, troop: 91500 }, 'WC11: TRICARE does not count'); assert.equal(w11.otherPayer, PAYER.tricare);
  assert.deepEqual(row(fill(80000, 'generic', 1016, { extraHelp: true })), { you: 254, plan: 762, other: 0, troop: 80254 }, 'WC12 (D2)');
  const w14 = fill(30000, 'generic', 4000, { extraHelp: true });
  assert.deepEqual(row(w14), { you: 510, plan: 0, other: 3490, troop: 34000 }, 'WC14: both count'); assert.equal(w14.otherPayer, PAYER.extraHelp);
  assert.deepEqual(row(fill(210000, 'generic', 9600, { extraHelp: true })), { you: 0, plan: 9600, other: 0, troop: 210000 }, 'WC15');
  assert.deepEqual(row(fill(86000, 'generic', 12000, { extraHelp: true })), { you: 510, plan: 9000, other: 2490, troop: 89000 }, 'WC24');
  assert.deepEqual(row(fill(34000, 'generic', 400, { extraHelp: true })), { you: 400, plan: 0, other: 0, troop: 34400 }, 'WC25');
});

test('Chart 3 and the price change (WC16, WC18)', () => {
  assert.equal(whatNext(2, 145000), 65000, 'WC16 Stage 2'); assert.equal(whatNext(1, 40000), 21500, 'WC16 Stage 1');
  assert.equal(priceChange(5000, 4580), -8.4, 'WC18'); assert.equal(priceChange(5000, 5300), 6); assert.equal(priceChange(5000, 5000), 0);
});

test('the $615.00 rule and the price rules (WC28, WC29)', () => {
  for (const kind of ['insulin', 'vaccine']) assert.throws(() => fill(61500, kind, 21000), /exactly the deductible/, `WC28: no ${kind} at exactly $615.00`);
  assert.equal(fill(61500, 'generic', 12000).you, 3000, 'a generic may follow the landing fill');
  const w29 = fill(90000, 'vaccine', 21000); assert.equal(w29.discount, 2100); assert.equal(fill(210000, 'vaccine', 21000).discount, 4200);
  assert.throws(() => fill(90000, 'insulin', 1016), /\$0\.20/, 'WC29: an applicable drug at $10.16');
  assert.equal(fill(90000, 'generic', 1016).you, 254, 'WC29: a generic at $10.16');
  assert.throws(() => fill(90000, 'generic', 1018), /\$0\.04/, 'a Stage 2 generic not in $0.04 steps');
  assert.throws(() => fill(90000, 'insulin', 30000, { extraHelp: true }), /Extra Help/, 'no applicable drug for the Extra Help member');
  assert.throws(() => fill(90000, 'generic', 16000, { tricare: 5000 }), /share/, 'TRICARE pays part of the share only');
  assert.throws(() => fill(30000, 'generic', 16000, { tricare: 100 }), /deductible/, 'no TRICARE in Stage 1');
  assert.deepEqual(row(fill(30000, 'partB', 4500)), { you: 0, plan: 4500, other: 0, troop: 30000 }, 'a Part B vaccine as the plan applied it');
});
