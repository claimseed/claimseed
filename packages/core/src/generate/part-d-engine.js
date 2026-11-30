// part-d-engine.js — the 2026 defined standard Part D benefit, one fill at a time, in whole cents. A fill is priced
// from the member's true out-of-pocket costs (TrOOP) before it: Stage 1 while TrOOP is below the deductible, Stage 2
// from it, Stage 3 from the out-of-pocket threshold. TrOOP counts what the member paid and Extra Help, never TRICARE
// or the manufacturer discount. A fill that would cross the deductible or the threshold is refused (the generator
// prices a landing fill to the cent instead); an applicable drug is never filled with TrOOP at exactly the deductible.
// The values are reference-data/cms-annual-parameters.json's (years.2026.partD).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PD = JSON.parse(fs.readFileSync(path.join(HERE, '../../reference-data/cms-annual-parameters.json'), 'utf-8')).years['2026'].partD;
const c = (dollars) => Math.round(dollars * 100);
export const PARAMS = Object.freeze({
  deductible: c(PD.deductible.value), threshold: c(PD.outOfPocketThreshold.value), share: PD.initialCoinsurance.value,
  insulinMonth: c(PD.insulinMonthCap.value), lisGeneric: c(PD.lisCategory1Generic.value), lisOther: c(PD.lisCategory1Other.value),
  discount2: PD.manufacturerDiscountInitial.value, discount3: PD.manufacturerDiscountCatastrophic.value,
});
export const PAYER = { extraHelp: 'Extra Help', tricare: 'TRICARE', discount: 'Manufacturer Discount Program' };

const refuse = (what) => Object.assign(new Error(`part-d engine: ${what}`), { code: 'FILL' });
export const stageOf = (troop) => (troop < PARAMS.deductible ? 1 : troop < PARAMS.threshold ? 2 : 3);

/**
 * priceFill({ troop, kind, price, days, extraHelp, tricare }) -> { stage, you, plan, other, otherPayer, extraHelp,
 * tricare, discount, troopAfter }. Amounts in cents. kind: generic | insulin | vaccine (zoster) | partB (a Part B
 * vaccine as a plan wrongly applied it: the plan pays it all). tricare: what TRICARE pays of the member's Stage 2 share.
 */
export function priceFill({ troop, kind, price, days = 30, extraHelp = false, tricare = 0 }) {
  if (!Number.isInteger(troop) || troop < 0 || !Number.isInteger(price) || price <= 0) throw refuse('amounts in whole cents');
  const stage = stageOf(troop);
  const out = { stage, you: 0, plan: 0, other: 0, otherPayer: null, extraHelp: 0, tricare: 0, discount: 0, troopAfter: troop };
  const land = (counted) => {
    const limit = stage === 1 ? PARAMS.deductible : stage === 2 ? PARAMS.threshold : Infinity;
    if (troop + counted > limit) throw refuse('the fill would straddle a stage boundary');
    out.troopAfter = troop + counted;
  };
  if (kind === 'partB') { out.plan = price; return out; }
  if (kind === 'insulin' || kind === 'vaccine') {
    if (extraHelp) throw refuse('no applicable drug for the Extra Help member');
    if (tricare) throw refuse('no other payer on an applicable-drug row');
    if (price % 20) throw refuse('an applicable drug is priced in multiples of $0.20');
    if (troop === PARAMS.deductible) throw refuse('no applicable drug with TrOOP at exactly the deductible');
    const disc = stage === 2 ? price * PARAMS.discount2 : stage === 3 ? price * PARAMS.discount3 : 0;
    out.discount = Math.round(disc); out.other = out.discount; out.otherPayer = out.discount ? PAYER.discount : null;
    if (kind === 'insulin') {
      const months = Math.ceil(days / 30);
      out.you = stage === 3 ? 0 : Math.min(months * PARAMS.insulinMonth, price * PARAMS.share);
    }
    out.plan = price - out.you - out.other;
    land(out.you);
    return out;
  }
  if (kind !== 'generic') throw refuse('unknown kind');
  if (stage === 3) { if (tricare) throw refuse('TRICARE has no share to pay in Stage 3'); out.plan = price; return out; }
  if (extraHelp && tricare) throw refuse('one other payer on a row');
  if (stage === 1) {
    if (tricare) throw refuse('TRICARE pays only from the deductible on');
    if (extraHelp) {   // the deductible is eliminated: the member pays the lesser of the copay and the price, Extra Help the rest
      out.you = Math.min(PARAMS.lisGeneric, price); out.extraHelp = price - out.you;
      out.other = out.extraHelp; out.otherPayer = out.extraHelp ? PAYER.extraHelp : null;
      land(price); return out;
    }
    out.you = price; land(price); return out;
  }
  if (price % 4) throw refuse('a Stage 2 generic is priced in multiples of $0.04');
  const share = price * PARAMS.share;
  out.plan = price - share;
  if (extraHelp) {
    out.you = Math.min(PARAMS.lisGeneric, share); out.extraHelp = share - out.you;
    out.other = out.extraHelp; out.otherPayer = out.extraHelp ? PAYER.extraHelp : null;
    land(share); return out;
  }
  if (tricare < 0 || tricare > share) throw refuse('TRICARE pays part of the member\'s share');
  out.tricare = tricare; out.other = tricare; out.otherPayer = tricare ? PAYER.tricare : null; out.you = share - tricare;
  land(out.you);
  return out;
}

// what the member still has to pay to move on: to the deductible in Stage 1, to the threshold in Stage 2
export const whatNext = (stage, troop, { deductible = PARAMS.deductible, threshold = PARAMS.threshold } = {}) => Math.max(0, (stage === 1 ? deductible : threshold) - troop);
// the percentage change of a drug's price since its first fill of the year, to one decimal
export const priceChange = (first, now) => Math.round(((now - first) / first) * 1000) / 10;
