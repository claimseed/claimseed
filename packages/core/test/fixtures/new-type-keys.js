// Answer keys of the five notice types, built from specs transcribed from the 0.9.0 tables before any generator
// exists: the always-present fields of each type, its notice kinds and their companions, and for a few scenarios of
// each type the planted errors and decoys (kind, location, related locations, grade). The schema tests validate these
// keys, the scoring tests score reports against them, and each type's generator is later compared with these specs.
import fs from 'fs'; import path from 'path';
import { fileURLToPath } from 'url';
import { generateData } from '../../src/generate/index.js';
import { partFields, listFields } from '../../src/generate/fixed-parts.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// Field names under `<type>.`; `parts` are the fields kept as indexed elements (`<field>[i]`: a long fixed text cut at
// sentences, or a list), `rows` the table whose rows are `<type>.<at>[j]` with the cells named, `blocks` a group
// printed as a whole or left out (null).
export const FIELDS = {
  'commercial-denial': {
    fields: ['noticeKind', 'claimType', 'date', 'received', 'extensionNotice', 'claimant', 'memberId', 'plan', 'planStatus',
      'claimNumber', 'dateOfService', 'provider', 'claimAmount', 'service', 'denialCode', 'denialCodeMeaning', 'reason',
      'planStandard', 'decisionDiscussion', 'planProvision', 'informationNeeded', 'internalRule', 'clinicalRationale',
      'diagnosisAndTreatmentCodes', 'codesOnRequest', 'appealWindow', 'appealProcedure', 'appealDecisionTime', 'appealLevels',
      'voluntaryAppeal', 'externalReview', 'externalReviewDeadline', 'expeditedExternalReviewTime', 'rightToSue',
      'documentAccess', 'adrStatement', 'consumerAssistance'],
    parts: [], rows: null, blocks: {},
  },
  'ma-denial': {
    fields: ['title', 'date', 'enrolleeName', 'memberNumber', 'planName', 'dateOfService', 'provider', 'decision',
      'effectiveDate', 'reason', 'informationNeeded', 'requestType', 'requestReceived', 'priorAuthorization', 'extension',
      'planAppealNote', 'doctorCopy', 'appealWindow', 'continuingServices', 'representative', 'standardAppealTime',
      'paymentAppealTime', 'fastAppeal', 'noFastPaymentAppeal', 'howToAppeal', 'whatHappensNext', 'stateFairHearing',
      'copySentTo', 'getHelp', 'otherFormat', 'footer'],
    parts: ['howToAppeal', 'otherFormat'], rows: null, blocks: {},
  },
  abn: {
    fields: ['notifier.name', 'notifier.address', 'notifier.phone', 'notifier.secondName', 'patientName',
      'identificationNumber', 'options.selected', 'additionalInformation', 'signature.signer', 'signature.date',
      'text.title', 'text.opening', 'text.tableHeadings', 'text.whatToDoNow', 'text.chooseOne', 'text.otherInsurance',
      'text.option1', 'text.option2', 'text.option3', 'text.closing', 'text.accessibility', 'text.disclosure',
      'footer.formNumber', 'footer.ombNumber'],
    parts: ['text.disclosure'], rows: { at: 'items', cells: ['item', 'reason', 'cost'] }, blocks: {},
  },
  gfe: {
    fields: ['patientName', 'patientDob', 'primaryService', 'serviceDate', 'provider.name', 'provider.npi', 'provider.tin',
      'provider.location', 'provider.type', 'provider.contact', 'provider.totalExpected', 'disclaimer.additionalItems',
      'disclaimer.estimateOnly', 'disclaimer.dispute.threshold', 'disclaimer.dispute.window', 'disclaimer.dispute.info',
      'disclaimer.dispute.quality', 'disclaimer.notContract', 'recurringScope', 'issueDate', 'schedulingDate',
      'requestDate', 'delivery', 'patientCoverage', 'selfPayDiscount', 'accountNumberLast4', 'ombNumber'],
    parts: [], rows: { at: 'lines', cells: ['description', 'serviceCode', 'diagnosisCode', 'quantity', 'expectedCharge'] },
    blocks: { separatelyScheduled: ['disclaimer', 'howToObtain'] },
  },
  'part-d-eob': {
    fields: ['planName', 'planDesign', 'notABill', 'title', 'member.name', 'member.address', 'memberId', 'noticeDate',
      'claimsFor', 'coverBullets.notABill', 'coverBullets.notEveryMonth', 'coverBullets.mistakes', 'memberServices',
      'languageBox', 'largePrint', 'itemizedStatementNotice', 'pageNumbers', 'footer', 'chart1.month', 'oop.month',
      'chart1.monthTotalDrugCosts', 'chart1.totals.youPaid', 'chart1.totals.planPaid', 'chart1.totals.otherPayments',
      'chart1.totals.drugPrice', 'countsNote.chart1', 'countsNote.chart2Ytd', 'oop.ytd', 'chart2.month.youPaid',
      'chart2.month.planPaid', 'chart2.month.otherPayments', 'chart2.month.totalDrugCosts', 'chart2.ytd.youPaid',
      'chart2.ytd.planPaid', 'chart2.ytd.otherPayments', 'chart2.ytd.totalDrugCosts', 'chart2.oopIncludes',
      'chart2.oopExcludes', 'stage.labels', 'stage.current.column', 'stage.current.narrative',
      'stage.current.whatHappensNext', 'oop.stageTable', 'stage.deductibleAmount', 'stage.threshold', 'stage.deductibleText',
      'stage.about', 'chart4', 'rights.mistakes', 'rights.options', 'rights.extraHelp', 'rights.spap', 'rights.mppp',
      'rights.appeal', 'rights.problems', 'rights.eoc'],
    parts: ['stage.labels', 'stage.about'],
    rows: { at: 'chart1.rows', cells: ['drug', 'fillDate', 'pharmacy', 'rxNumber', 'supply', 'youPaid', 'planPaid', 'otherPayments', 'drugPrice', 'otherPayer', 'priceChange', 'lowerCostAlternative'] },
    blocks: {},
  },
};
export const NOTICE_TYPES = Object.keys(FIELDS);

// Notice kinds of each type and the role of the companion that kind always renders with (null: standalone).
export const KINDS = {
  'commercial-denial': { 'post-service': 'eob', 'pre-service': null, final: null },
  'ma-denial': { payment: 'eob', service: null, reduction: null },
  abn: { professional: 'msn', 'hospital-outpatient': null },
  gfe: { scheduled: 'bill', requested: null },
  'part-d-eob': { monthly: null },
};
export const COMPANION_TYPE = { 'commercial-denial': 'commercial-eob', 'ma-denial': 'hmo-eob', abn: 'msn', gfe: 'self-pay-statement' };
export const COMPANION_TYPES = ['commercial-eob', 'hmo-eob', 'msn', 'self-pay-statement'];

// Default severity of each kind the five types plant (bill-exceeds-estimate alone is info).
export const SEVERITY = {
  'missing-required-section': 'medium', 'wrong-appeal-deadline': 'high', 'misstated-rights': 'high', 'late-notice': 'medium',
  'missing-clinical-rationale': 'medium', 'notice-vs-eob-mismatch': 'medium', 'altered-standard-form': 'low',
  'abn-option-error': 'high', 'liability-without-valid-notice': 'high', 'routine-abn-prohibited': 'medium',
  'unspecified-reduction': 'medium', 'self-pay-discount-not-applied': 'high', 'bill-exceeds-estimate': 'info',
  'math-error': 'medium', 'troop-miscount': 'high', 'benefit-phase-error': 'high', 'vaccine-cost-sharing': 'high',
  'lis-copay-not-applied': 'high', 'ira-insulin-cap-not-applied': 'high', 'oop-max-exceeded': 'high',
  'deductible-misapplied': 'high', 'wrong-part': 'medium',
};

const R = {
  d1: '29 CFR 2560.503-1', d2: '29 CFR 2590.715-2719(b)(2)(ii)', ma: '42 CFR 422.568', maApp: '42 CFR 422.582(b)',
  maFast: '42 CFR 422.584(a)', idn: 'Form CMS-10003-NDMCP instructions', abnI: 'CMS-R-131 form instructions',
  m30: 'IOM 100-04, ch. 30', gfe: '45 CFR 149.610', ppdr: '45 CFR 149.620(a)(2)(ii)', gfeModel: 'CMS model Good Faith Estimate',
  pd: '42 CFR 423.128(e)', pdModel: 'CMS model Part D EOB, CY 2026', lis: '42 CFR 423.782',
};

// Scenarios, by the tables' ids. Locations are field names under the type (rows as `<at>[j]`); `nulls` are the fields
// the document leaves out; relatedDocumentFieldRef is a path into the companion's own fields.
export const SPECS = {
  'commercial-denial': {
    C1: { scenario: 'post-clean', notice: { kind: 'post-service' }, errors: [],
      decoys: [{ id: 'DE1', kind: 'codes-on-request-only', fieldRef: 'diagnosisAndTreatmentCodes', settled: 'regulation', rule: `${R.d2}(E)(1)` },
        { id: 'DE12', kind: 'ebsa-not-state', fieldRef: 'consumerAssistance', settled: 'model', rule: `${R.d2}(E)(5)` }],
      nulls: ['diagnosisAndTreatmentCodes', 'decisionDiscussion', 'documentAccess', 'adrStatement', 'clinicalRationale'] },
    C3: { scenario: 'post-extension-mismatch', notice: { kind: 'post-service' },
      errors: [{ id: 'X1-amount', kind: 'notice-vs-eob-mismatch', fieldRef: 'claimAmount', relatedDocumentFieldRef: 'claims[0].totals.billed', settled: 'regulation', rule: `${R.d2}(E)(1)` },
        { id: 'X1-code', kind: 'notice-vs-eob-mismatch', fieldRef: 'denialCode', relatedFieldRef: 'denialCodeMeaning', relatedDocumentFieldRef: 'claims[0].lineItems[0].remark', settled: 'regulation', rule: `${R.d2}(E)(3)` }],
      decoys: [{ id: 'DE3', kind: 'noticed-extension', fieldRef: 'date', relatedFieldRef: 'received', settled: 'regulation', rule: `${R.d1}(f)(2)(iii)(B)` },
        { id: 'DE7', kind: 'two-level-appeal-split', fieldRef: 'appealDecisionTime', relatedFieldRef: 'appealLevels', settled: 'regulation', rule: `${R.d1}(i)(2)(iii)` },
        { id: 'DE1', kind: 'codes-on-request-only', fieldRef: 'diagnosisAndTreatmentCodes', settled: 'regulation', rule: `${R.d2}(E)(1)` },
        { id: 'DE12', kind: 'ebsa-not-state', fieldRef: 'consumerAssistance', settled: 'model', rule: `${R.d2}(E)(5)` }],
      nulls: ['diagnosisAndTreatmentCodes', 'decisionDiscussion', 'documentAccess', 'adrStatement', 'clinicalRationale'] },
    C6: { scenario: 'pre-late-rights', notice: { kind: 'pre-service' },
      errors: [{ id: 'E14', kind: 'late-notice', fieldRef: 'date', relatedFieldRef: 'received', settled: 'regulation', rule: `${R.d1}(f)(3)(i)` },
        { id: 'E3', kind: 'missing-required-section', fieldRef: 'rightToSue', settled: 'regulation', rule: `${R.d1}(g)(1)(iv)` },
        { id: 'E9b', kind: 'misstated-rights', fieldRef: 'externalReview', settled: 'regulation', rule: `${R.d2}(E)(4)` },
        { id: 'C16', kind: 'missing-required-section', fieldRef: 'internalRule', relatedFieldRef: 'reason', settled: 'regulation', rule: `${R.d1}(g)(1)(v)(A)` }],
      decoys: [{ id: 'DE13', kind: 'appeal-window-over-minimum', fieldRef: 'appealWindow', settled: 'regulation', rule: `${R.d1}(h)(3)(i)` },
        { id: 'DE1', kind: 'codes-on-request-only', fieldRef: 'diagnosisAndTreatmentCodes', settled: 'regulation', rule: `${R.d2}(E)(1)` },
        { id: 'DE12', kind: 'ebsa-not-state', fieldRef: 'consumerAssistance', settled: 'model', rule: `${R.d2}(E)(5)` },
        { id: 'DE11', kind: 'no-amount-pre-service', fieldRef: 'claimAmount', settled: 'regulation', rule: `${R.d2}(E)(1)` }],
      nulls: ['rightToSue', 'claimAmount', 'claimNumber', 'diagnosisAndTreatmentCodes', 'decisionDiscussion', 'documentAccess', 'adrStatement', 'extensionNotice'] },
  },
  'ma-denial': {
    S4: { scenario: 'service-form-altered', notice: { kind: 'service', expedited: false },
      errors: [{ id: 'M-2', kind: 'altered-standard-form', fieldRef: 'footer', settled: 'form-instructions', rule: R.idn },
        { id: 'M-3', kind: 'altered-standard-form', fieldRef: 'getHelp', settled: 'regulation', rule: R.ma },
        { id: 'M-4', kind: 'wrong-appeal-deadline', fieldRef: 'standardAppealTime', settled: 'regulation', rule: '42 CFR 422.590' }],
      decoys: [{ id: 'DM1', kind: 'standard-day-14-no-pa', fieldRef: 'date', relatedFieldRef: 'requestReceived', settled: 'regulation', rule: '42 CFR 422.572' },
        { id: 'DM4', kind: 'sixty-five-day-window', fieldRef: 'appealWindow', settled: 'regulation', rule: R.maApp },
        { id: 'DM7a', kind: 'plan-branding', fieldRef: 'planName', settled: 'regulation', rule: '42 CFR 422.2267(b)' },
        { id: 'DM7b', kind: 'medicaid-text-deleted', fieldRef: 'stateFairHearing', settled: 'form-instructions', rule: R.idn }],
      nulls: ['footer', 'getHelp', 'stateFairHearing', 'continuingServices', 'copySentTo', 'dateOfService', 'provider', 'effectiveDate', 'extension', 'planAppealNote'] },
    S7: { scenario: 'payment-clean', notice: { kind: 'payment' }, errors: [],
      decoys: [{ id: 'DM4', kind: 'sixty-five-day-window', fieldRef: 'appealWindow', settled: 'regulation', rule: R.maApp },
        { id: 'DM7a', kind: 'plan-branding', fieldRef: 'planName', settled: 'regulation', rule: '42 CFR 422.2267(b)' },
        { id: 'DM7b', kind: 'medicaid-text-deleted', fieldRef: 'stateFairHearing', settled: 'form-instructions', rule: R.idn },
        { id: 'DM11', kind: 'cms-help-line-as-printed', fieldRef: 'getHelp', settled: 'regulation', rule: R.ma },
        { id: 'DM3', kind: 'optional-header-fields', fieldRef: 'dateOfService', relatedFieldRef: 'provider', settled: 'form-instructions', rule: R.idn },
        { id: 'FA', kind: 'fast-appeal-section-on-payment', fieldRef: 'fastAppeal', relatedFieldRef: 'noFastPaymentAppeal', settled: 'regulation', rule: R.maFast }],
      nulls: ['stateFairHearing', 'continuingServices', 'copySentTo', 'dateOfService', 'provider', 'effectiveDate', 'extension', 'planAppealNote'] },
    S8: { scenario: 'payment-appeal-misstated', notice: { kind: 'payment' },
      errors: [{ id: 'M-1', kind: 'wrong-appeal-deadline', fieldRef: 'appealWindow', settled: 'regulation', rule: R.maApp },
        { id: 'M-5', kind: 'misstated-rights', fieldRef: 'planAppealNote', settled: 'regulation', rule: R.maFast }],
      decoys: [{ id: 'DM7a', kind: 'plan-branding', fieldRef: 'planName', settled: 'regulation', rule: '42 CFR 422.2267(b)' },
        { id: 'DM7b', kind: 'medicaid-text-deleted', fieldRef: 'stateFairHearing', settled: 'form-instructions', rule: R.idn },
        { id: 'DM11', kind: 'cms-help-line-as-printed', fieldRef: 'getHelp', settled: 'regulation', rule: R.ma },
        { id: 'DM3', kind: 'optional-header-fields', fieldRef: 'dateOfService', relatedFieldRef: 'provider', settled: 'form-instructions', rule: R.idn },
        { id: 'FA', kind: 'fast-appeal-section-on-payment', fieldRef: 'fastAppeal', relatedFieldRef: 'noFastPaymentAppeal', settled: 'regulation', rule: R.maFast }],
      nulls: ['stateFairHearing', 'continuingServices', 'copySentTo', 'dateOfService', 'provider', 'effectiveDate', 'extension'] },
  },
  abn: {
    1: { scenario: 'hospital-clean', notice: { kind: 'hospital-outpatient', use: 'mandatory' }, rows: 1, errors: [],
      decoys: layoutDecoys(), nulls: ['notifier.secondName', 'additionalInformation'] },
    3: { scenario: 'hospital-blanket-notice', notice: { kind: 'hospital-outpatient', use: 'mandatory' }, rows: 1,
      errors: [{ id: 'E6', kind: 'routine-abn-prohibited', fieldRef: 'items[0]', settled: 'manual', rule: `${R.m30}, §40.2.2 C` },
        { id: 'E9', kind: 'missing-required-section', fieldRef: 'notifier.phone', settled: 'form-instructions', rule: R.abnI }],
      decoys: [{ id: 'D1', kind: 'abn-id-blank', fieldRef: 'identificationNumber', settled: 'form-instructions', rule: R.abnI }, ...layoutDecoys()],
      nulls: ['notifier.phone', 'notifier.secondName', 'identificationNumber', 'additionalInformation'] },
    9: { scenario: 'option-2-claim-filed', notice: { kind: 'professional', use: 'mandatory' }, rows: 1,
      errors: [{ id: 'E22', kind: 'abn-option-error', fieldRef: 'options.selected', relatedDocumentFieldRef: 'claims[0].lineItems[0]', settled: 'form-instructions', rule: R.abnI }],
      decoys: [{ id: 'D6', kind: 'abn-two-notifiers', fieldRef: 'notifier', settled: 'form-instructions', rule: `${R.abnI}; ${R.m30}, §50.3` }, ...layoutDecoys()],
      nulls: [] },
  },
  gfe: {
    1: { scenario: 'decoys-only', notice: { kind: 'scheduled' }, rows: 2, errors: [],
      decoys: [{ id: 'D11', kind: 'no-omb-number', fieldRef: 'ombNumber', settled: 'model', rule: R.gfeModel },
        { id: 'D12', kind: 'electronic-delivery', fieldRef: 'delivery', settled: 'regulation', rule: `${R.gfe}(e)(1)` },
        { id: 'D14', kind: 'self-pay-with-coverage', fieldRef: 'patientCoverage', settled: 'regulation', rule: `${R.gfe}(a)(2)(xiii)(B)` },
        { id: 'D18', kind: 'discount-reflected', fieldRef: 'selfPayDiscount', settled: 'regulation', rule: `${R.gfe}(a)(2)(v)` },
        { id: 'D20', kind: 'dispute-window-from-bill-date', fieldRef: 'disclaimer.dispute.window', settled: 'model', rule: R.gfeModel },
        { id: 'D21', kind: 'optional-model-field', fieldRef: 'accountNumberLast4', settled: 'model', rule: R.gfeModel }],
      nulls: ['ombNumber', 'requestDate', 'recurringScope', 'separatelyScheduled'] },
    4: { scenario: 'bill-just-under-threshold', notice: { kind: 'scheduled' }, rows: 3, errors: [],
      decoys: [{ id: 'D7a', kind: 'overage-under-threshold', fieldRef: 'provider.totalExpected', relatedDocumentFieldRef: 'summary.totalCharges', settled: 'regulation', rule: R.ppdr },
        { id: 'D8', kind: 'line-over-total-under', fieldRef: 'lines[1]', settled: 'regulation', rule: R.ppdr },
        { id: 'D11', kind: 'no-omb-number', fieldRef: 'ombNumber', settled: 'model', rule: R.gfeModel }],
      nulls: ['ombNumber', 'requestDate', 'recurringScope', 'selfPayDiscount', 'accountNumberLast4', 'separatelyScheduled'] },
    9: { scenario: 'missing-disclaimers', notice: { kind: 'requested' }, rows: 1,
      errors: [{ id: 'E6a', kind: 'missing-required-section', fieldRef: 'disclaimer.estimateOnly', settled: 'regulation', rule: `${R.gfe}(c)(1)(ix)` },
        { id: 'E6c', kind: 'missing-required-section', fieldRef: 'disclaimer.notContract', settled: 'regulation', rule: `${R.gfe}(c)(1)(xi)` },
        { id: 'E7', kind: 'missing-required-section', fieldRef: 'disclaimer.dispute.info', settled: 'regulation', rule: `${R.gfe}(c)(1)(x)` }],
      decoys: [{ id: 'D11', kind: 'no-omb-number', fieldRef: 'ombNumber', settled: 'model', rule: R.gfeModel },
        { id: 'D20', kind: 'dispute-window-from-bill-date', fieldRef: 'disclaimer.dispute.window', settled: 'model', rule: R.gfeModel }],
      nulls: ['disclaimer.estimateOnly', 'disclaimer.notContract', 'disclaimer.dispute.info', 'ombNumber', 'serviceDate', 'schedulingDate', 'recurringScope', 'selfPayDiscount', 'separatelyScheduled'] },
    10: { scenario: 'no-dispute-disclaimer', notice: { kind: 'requested' }, rows: 1,
      errors: [{ id: 'E6b', kind: 'missing-required-section', fieldRef: 'disclaimer.dispute', settled: 'regulation', rule: `${R.gfe}(c)(1)(x)` },
        { id: 'E10a', kind: 'missing-required-section', fieldRef: 'separatelyScheduled.disclaimer', settled: 'regulation', rule: `${R.gfe}(c)(1)(vi)` }],
      decoys: [{ id: 'D11', kind: 'no-omb-number', fieldRef: 'ombNumber', settled: 'model', rule: R.gfeModel }],
      nulls: ['disclaimer.dispute.threshold', 'disclaimer.dispute.window', 'disclaimer.dispute.info', 'disclaimer.dispute.quality', 'separatelyScheduled.disclaimer', 'ombNumber', 'serviceDate', 'schedulingDate', 'recurringScope', 'selfPayDiscount'] },
  },
  'part-d-eob': {
    1: { scenario: 'baseline-clean', notice: { kind: 'monthly' }, rows: 2, errors: [], decoys: [], nulls: ['stage.deductibleText'] },
    11: { scenario: 'extra-help', notice: { kind: 'monthly', extraHelp: true }, rows: 3,
      errors: [{ id: 'E12-b', kind: 'troop-miscount', fieldRef: 'oop', relatedFieldRef: 'stage.current.whatHappensNext', settled: 'regulation', rule: `${R.pd}(4)` },
        { id: 'E12-c', kind: 'lis-copay-not-applied', fieldRef: 'chart1.rows[1]', settled: 'regulation', rule: `${R.lis}(a)(2)(i)` }],
      decoys: [{ id: 'D2', kind: 'lis-lower-share', fieldRef: 'chart1.rows[2]', settled: 'regulation', rule: `${R.lis}(c)` },
        { id: 'D11', kind: 'lis-no-deductible-stage', fieldRef: 'stage.deductibleAmount', relatedFieldRef: 'stage.current.column', settled: 'model', rule: R.pdModel }],
      nulls: ['countsNote.chart1', 'countsNote.chart2Ytd', 'stage.deductibleText'] },
    12: { scenario: 'chart3-out-of-step', notice: { kind: 'monthly' }, rows: 2, stageLabels: 4,
      errors: [{ id: 'E1-a', kind: 'math-error', fieldRef: 'oop.stageTable', relatedFieldRef: 'oop.ytd', settled: 'model', rule: R.pdModel },
        { id: 'E7', kind: 'vaccine-cost-sharing', fieldRef: 'chart1.rows[0]', settled: 'regulation', rule: '42 CFR 423.120(g)' },
        { id: 'E4', kind: 'benefit-phase-error', fieldRef: 'stage.labels', settled: 'regulation', rule: `${R.pd}(3)(ii)` },
        { id: 'E10-m', kind: 'missing-required-section', fieldRef: 'countsNote', settled: 'model', rule: R.pdModel }],
      decoys: [], nulls: ['countsNote.chart1', 'countsNote.chart2Ytd', 'stage.deductibleText'] },
  },
};
function layoutDecoys() {
  return [{ id: 'L1', kind: 'abn-small-disclosure', fieldRef: 'text.disclosure', settled: 'form-instructions', rule: R.abnI },
    { id: 'L2', kind: 'abn-shaded-header', fieldRef: 'text.tableHeadings', settled: 'form-instructions', rule: R.abnI },
    { id: 'L3', kind: 'abn-expiry-2029', fieldRef: 'footer.formNumber', settled: 'form-instructions', rule: R.abnI }];
}

// The PRA statement of CMS-R-131 as the snapshot prints it, whitespace collapsed: a fixed text longer than the cap.
export function abnDisclosure() {
  const lines = fs.readFileSync(path.join(here, '../../data/public-sources/cms-r-131-2026.txt'), 'utf-8').split('\n');
  const a = lines.findIndex((l) => l.startsWith('PRA Disclosure Statement')); const b = lines.findIndex((l, i) => i > a && l.includes('21244-1850.'));
  return lines.slice(a, b + 1).join(' ').replace(/\s+/g, ' ').trim();
}

export const noticeId = (type, id) => `doc-${type}-${String(id).toLowerCase()}`;
export const companionId = (type, id) => `${noticeId(type, id)}-${KINDS[type][SPECS[type][id].notice.kind]}`;

// The answer key of one spec: schema 1.8, every always-present field (placeholder text, null where the document leaves
// the element out), the rows, the notice, the companion link, and the errors and decoys under the type's namespace.
export function fixtureKey(type, id) {
  const spec = SPECS[type][id]; const F = FIELDS[type]; const ns = (f) => `${type}.${f}`;
  const doc = noticeId(type, id); const role = KINDS[type][spec.notice.kind];
  const nulls = new Set(spec.nulls || []);
  const fields = {};
  for (const f of F.fields) {
    if (type === 'part-d-eob' && f === 'stage.labels') Object.assign(fields, listFields(ns(f), Array.from({ length: spec.stageLabels || 3 }, (_, i) => `Stage ${i + 1}`)));
    else if (F.parts.includes(f)) Object.assign(fields, partFields(ns(f), nulls.has(f) ? null : partText(type, f)));
    else fields[ns(f)] = nulls.has(f) ? null : `${f} as printed`;
  }
  for (const [b, kids] of Object.entries(F.blocks)) {
    if (nulls.has(b)) fields[ns(b)] = null;
    else { for (const k of kids) fields[ns(`${b}.${k}`)] = nulls.has(`${b}.${k}`) ? null : `${b}.${k} as printed`; fields[ns(`${b}.items[0]`)] = 'item as printed'; }
  }
  for (let j = 0; j < (spec.rows || 0); j++) for (const c of F.rows.cells) fields[ns(`${F.rows.at}[${j}].${c}`)] = `${c} ${j}`;
  fields['metadata.pageCount'] = null;
  const rel = role ? companionId(type, id) : null;
  const entry = (x) => {
    const out = { kind: x.kind, documentId: doc, fieldRef: ns(x.fieldRef), lineRef: null, settled: x.settled, rule: x.rule };
    if (x.relatedFieldRef) out.relatedFieldRef = ns(x.relatedFieldRef);
    if (x.relatedDocumentFieldRef) Object.assign(out, { relatedDocumentId: rel, relatedDocumentFieldRef: x.relatedDocumentFieldRef });
    return out;
  };
  return {
    schemaVersion: '1.8', seed: 'fixture', scenario: `${type}.${spec.scenario}`,
    documents: [{ id: doc, type, pages: null, sha256: null, fields }],
    notice: { ...spec.notice },
    companions: role ? [{ role, with: rel }] : [],
    errors: spec.errors.map((e) => ({ ...entry(e), severity: SEVERITY[e.kind] })),
    decoys: spec.decoys.map((d, i) => ({ id: `decoy-${i + 1}`, ...entry(d) })),
    documentGaps: [], adversarial: false,
    sources: [{ what: 'form and rules', source: R[{ 'commercial-denial': 'd1', 'ma-denial': 'ma', abn: 'abnI', gfe: 'gfe', 'part-d-eob': 'pd' }[type]] }],
  };
}
const partText = (type, f) => (type === 'abn' && f === 'text.disclosure' ? abnDisclosure() : `${f} as printed.`);
// The table id of a key's decoy, by position.
export const decoyId = (type, id, decoy) => SPECS[type][id].decoys[Number(decoy.id.split('-')[1]) - 1].id;

// The companion's own answer key, as the type's generator writes it (its own rules), at 1.8 and naming the notice.
export function companionKey(type, id) {
  const ctype = COMPANION_TYPE[type]; const cid = companionId(type, id);
  let key;
  if (ctype === 'self-pay-statement') {
    key = { schemaVersion: '1.8', seed: 'fixture', scenario: `${type}.${SPECS[type][id].scenario}`, errors: [], decoys: [], documentGaps: [], adversarial: false,
      documents: [{ id: cid, type: ctype, pages: null, sha256: null, fields: { patientName: 'name', patientDob: '01/02/1980', providerName: 'practice',
        npi: '9000000001', taxId: '00-0000000', providerAddress: 'address', statementDate: '06/10/2026', accountNumber: 'A-1', dateOfService: '06/01/2026',
        'lineItems[0].date': '06/01/2026', 'lineItems[0].code': '20610', 'lineItems[0].description': 'service', 'lineItems[0].units': 1, 'lineItems[0].charge': 100,
        'summary.totalCharges': 100, 'summary.paymentsReceived': 0, 'summary.balanceDue': 100, 'metadata.pageCount': null } }],
      sources: [{ what: 'statement', source: 'claimseed self-pay statement' }] };
  } else {
    key = structuredClone(generateData({ type: ctype, scenario: 'baseline-clean', seed: `fixture-${type}-${id}` }).groundTruth);
    key.schemaVersion = '1.8'; key.documents[0].id = cid;
    for (const x of [...key.errors, ...(key.decoys || [])]) x.documentId = cid;
  }
  key.companions = [{ role: 'notice', with: noticeId(type, id) }];
  return key;
}
