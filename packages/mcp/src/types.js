// What list_document_types says about each type. These lines describe a layout to an agent choosing one; they are
// never printed on a document. The public model each layout follows is in packages/core/templates/<type>/LINEAGE.md.
import { COMMERCIAL_TEXT } from '@claimseed/core';
export const DOCUMENT_TYPES = {
  'msn': { title: 'Medicare Summary Notice (Part B)', orientation: 'portrait',
    description: 'Notice Original Medicare sends about Part B claims: a summary dashboard, how to read the notice, claim detail by provider with service lines and notes, and how to handle denied claims and appeals.' },
  'itemized-bill': { title: 'Hospital itemized statement', orientation: 'portrait',
    description: 'Itemized statement from a fictional hospital: statement details and amount due, charge lines grouped by revenue code with HCPCS codes, insurance summary, payment options, aging summary and a financial-assistance notice.' },
  'ppo-eob': { title: 'Medicare Advantage PPO explanation of benefits', orientation: 'portrait cover and back pages, landscape claim detail',
    description: 'Monthly Part C explanation of benefits from a fictional Medicare Advantage PPO: per-line billed, plan-approved, plan-paid and member amounts, year-to-date totals, deductible and out-of-pocket progress, and notices.' },
  'hmo-eob': { title: 'Medicare Advantage HMO explanation of benefits', orientation: 'portrait',
    description: 'Monthly Part C explanation of benefits from a fictional Medicare Advantage HMO: per-line billed, plan-approved, plan-paid and member amounts, year-to-date totals, out-of-pocket progress, and notices.' },
  'commercial-eob': { title: COMMERCIAL_TEXT.typeTitle, orientation: COMMERCIAL_TEXT.typeOrientation, description: COMMERCIAL_TEXT.typeDescription },
  'commercial-denial': { title: 'Employer health plan claim denial letter', orientation: 'portrait letter pages',
    description: "Claim denial letter from a fictional self-funded employer health plan, in two fictional insurers' layouts: a post-service denial, a pre-service denial of a prior approval request, or a final denial after internal appeal. A post-service denial comes with the plan's EOB (commercial-eob, role eob)." },
  'ma-denial': { title: 'Medicare Advantage denial notice (CMS-10003-NDMCP)', orientation: 'portrait',
    description: "Notice of Denial of Medical Coverage (or Payment), form CMS-10003-NDMCP, from a fictional Medicare Advantage plan: a service denial, a reduction or stop of care, an expedited decision, or a payment denial. A payment denial comes with the plan's EOB for the claim (hmo-eob, role eob)." },
  'abn': { title: 'Advance Beneficiary Notice of Non-coverage (CMS-R-131)', orientation: 'portrait, one page',
    description: 'Advance Beneficiary Notice of Non-coverage, form CMS-R-131, given before an item or service that Original Medicare may not pay for. A notice from a doctor or supplier comes with the Medicare Summary Notice of the later claim (msn, role msn); a hospital outpatient notice stands alone.' },
  'gfe': { title: 'Good faith estimate for a self-pay patient', orientation: 'portrait, two pages',
    description: "Good faith estimate under the No Surprises Act from a fictional practice for an uninsured or self-pay patient. An estimate for scheduled care comes with the practice's later self-pay bill (self-pay-statement, role bill), to check whether the bill exceeds the estimate by $400 or more." },
  'part-d-eob': { title: 'Medicare Part D explanation of benefits', orientation: 'portrait, six pages',
    description: "Monthly 2026 Part D explanation of benefits from one fictional standard drug plan: this month's prescriptions, monthly and year-to-date totals, the payment stage, drug list changes, and rights. No companion." },
};
