// self-pay-statement.js — the provider's statement to a patient who pays for the care themselves (no plan): the
// statement that accompanies a good faith estimate once the service has been furnished. It bills the claim it is
// given (the estimate's patient, provider, account and lines, as the estimate's generator draws them) and asks for the
// whole charge: total charges, payments received (none), balance due. No plan, member ID, claim number or plan rows.
// Its own stream draws only the statement date (5 to 15 days after the service) and the billing office's number.
import { intBetween } from './rng.js';
import { phone555 } from './identifiers.js';
import { flattenFields } from './fields.js';

export const SELF_PAY_TYPE = 'self-pay-statement';
const r2 = (x) => Math.round(x * 100) / 100 + 0;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
const shortDate = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}`; };
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const cents = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const bad = (what) => Object.assign(new Error(`self-pay statement: ${what}`), { code: 'COMPANION' });

// claim: { patient: { name, dob }, provider: { name, npi, tin, addressLines: [street, cityStateZip], phone },
//          accountNumber, dateOfService, lines: [{ code, description, units, charge, dateOfService? }] }
export function assembleSelfPayStatement({ rng, claim }) {
  const { patient, provider, lines } = claim || {};
  if (!patient?.name || !isoDate(patient?.dob) || !provider?.name || !provider?.npi || !provider?.tin || !Array.isArray(provider?.addressLines) || !provider?.phone) throw bad('incomplete claim');
  if (!isoDate(claim.dateOfService) || typeof claim.accountNumber !== 'string' || !Array.isArray(lines) || !lines.length) throw bad('incomplete claim');
  for (const l of lines) if (!l.code || !l.description || !Number.isInteger(l.units) || l.units < 1 || !cents(l.charge) || (l.dateOfService !== undefined && !isoDate(l.dateOfService))) throw bad('bad line');
  const statementDate = addDays(claim.dateOfService, intBetween(rng, 5, 15));
  const billingPhone = phone555(rng, provider.phone.split('-')[0]);
  const lineItems = lines.map((l) => ({ date: shortDate(l.dateOfService || claim.dateOfService), code: l.code, description: l.description, units: l.units, charge: r2(l.charge) }));
  const totalCharges = r2(lineItems.reduce((s, l) => s + l.charge, 0));
  return {
    carrier: SELF_PAY_TYPE, scenario: null,
    patientName: patient.name, patientDob: shortDate(patient.dob),
    providerName: provider.name, npi: provider.npi, taxId: provider.tin, providerAddress: provider.addressLines.join(', '),
    providerPhone: provider.phone, billingPhone,
    statementDate: longDate(statementDate), accountNumber: claim.accountNumber, dateOfService: longDate(claim.dateOfService),
    lineItems,
    summary: { totalCharges, paymentsReceived: 0, balanceDue: totalCharges },
  };
}

// Its answer key (1.8): the statement's fields, no errors or decoys (the estimate is the notice under test), and the
// link to the estimate it accompanies (`with` is filled when the two are written).
export function selfPayKey({ data, claim, seed, scenario, sources }) {
  return {
    schemaVersion: '1.8', seed: String(seed), scenario,
    documents: [{ id: `${SELF_PAY_TYPE}-1`, type: SELF_PAY_TYPE, layout: SELF_PAY_TYPE, pages: null, format: 'pdf', degradation: null, degradationParams: null, sha256: null,
      fields: flattenFields(data), entities: {
        patient: { name: claim.patient.name, dob: claim.patient.dob },
        providers: [{ name: claim.provider.name, npi: claim.provider.npi, address: claim.provider.addressLines.join(', ') }],
        identifiers: { accountNumber: claim.accountNumber, taxId: claim.provider.tin },
      } }],
    errors: [], decoys: [], documentGaps: [], adversarial: false,
    sources, companions: [{ role: 'notice', with: null }],
  };
}
