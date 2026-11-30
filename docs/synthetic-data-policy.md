# Synthetic data policy

claimseed produces documents that resemble genuine medical bills and statements, yet none of them contains an actual
claim, plan, provider or person. Every contributor and maintainer must follow this policy, and continuous integration
checks enforce whatever can be verified automatically.

## The standard
**No value in this repository may be traceable to a real document**, and nothing in it may be *derived* from one —
not a name, not an amount, not a date, not the pattern of services on a page. Swapping the name on a real statement
does not make it synthetic: the physicians, dates and charges still identify a person.

## How values are made
| Value | Rule |
| --- | --- |
| Patient and provider names | From the curated lists in `src/generate/lexicon.js`. One reference patient keeps the surname "Specimen". Every individual provider is printed with the middle name "Specimen" (first name, Specimen, last name, credential). `verify-synthetic-npi.js --nppes`, run monthly in CI and on demand, looks up each first and last name the lists can produce in each state where providers are placed: it fails only when a real individual provider registered in that state has the full printed name, counts a real provider who shares only the first and last name as a warning (the job still passes), retries the public registry, and reports the names it could not check instead of treating them as clear. |
| Addresses | Real city, state and ZIP so the format is right; street names from a fictional list. |
| Insurer, employer, plan and facility names | The commercial EOB's two insurers, four employers and their plan names are fictional, with claimseed's own marks and colors (`packages/core/data/commercial-eob/insurers.json`). Facility, lab, ambulance and group-practice names are built from a word no licensed facility can carry, from `src/generate/lexicon.js` (`FACILITY_PARTS`, for example "Specimen", "Placeholder", "Sandbox"). |
| Phone numbers | Geographic area code + `555-01xx`, the only 555 block reserved for fiction. Never toll-free. The only exceptions are the public federal lines the CMS model notices themselves print: 1-800-MEDICARE and its TTY, Social Security and its TTY, Social Security's online application address for Extra Help that the Part D EOB prints, exactly as the CMS model prints it (secure.ssa.gov/i1020/start), and the HHS Office for Civil Rights voice and TDD lines, portal URL and mailing address exactly as printed in the public nondiscrimination-notice texts the layouts quote (45 CFR 92 Appendix A for the PPO layout; the HHS 2024 sample policy for the HMO layout). The commercial EOB also prints two public federal lines: the U.S. Department of Labor's Employee Benefits Security Administration (1-866-444-3272) and the federal No Surprises Help Desk (1-800-985-3059). The good faith estimate prints the same No Surprises line, 1-800-985-3059, with the CMS model's www.cms.gov/nosurprises/consumers and FederalPPDRQuestions@cms.hhs.gov, as the model prints them. By the owner's decision, the integrated denial notice's "Get help & more information" block prints its national help lines with their numbers exactly as form CMS-10003-NDMCP prints them: the Medicare line (with the form's own unclosed parenthesis after 1-800-633-4227), the Medicare Rights Center, the Elder Care Locator with eldercare.acl.gov/home, and the State Health Insurance Assistance Program with SHIPhelp.org. The checks pass each of those three organizations' numbers only inside that block's own words; the same number anywhere else (this policy included) or beside other words fails, and so does any other toll-free or vanity number. Apart from the Medicare Rights Center's number inside that block, 1-800-MEDICARE, with exactly that prefix, is the only vanity number allowed. No other real organization's contact details appear in any rendered document or stock file. The repository also keeps verbatim snapshots of the public-domain federal source documents (`packages/core/data/public-sources/`) as the reference for the stock-text provenance check; they contain whatever federal contact lines those documents print, are never rendered, and are not part of the npm package. |
| NPIs | 10 digits, Luhn-valid over the 80840 prefix, first digit **9**. NPPES issues only NPIs starting with 1 (2 is reserved), so a 9-prefixed NPI can never collide. |
| Medicare numbers (MBI) | 11 characters in the CMS shape with **S** in position 2 — a letter CMS never uses — so a specimen MBI is recognizable and can never be real. Strict MBI validators will reject it by design. |
| Member IDs, claim numbers, account numbers | Generated from the seed. |
| Dates | Relative to the scenario's processing period. |
| Amounts | Computed by the rules engine from catalog allowed amounts (public CMS fee schedules, cited per code) and a seeded provider markup. On the commercial EOB, the plan's in-network rate is the 2026 Medicare national amount (CMS files, cited per service in `reference-data/commercial/service-catalog.json`) times the average ratio of commercial to Medicare prices for its setting from a January 2022 Congressional Budget Office report (2.23 hospital, 1.29 physician); the provider's charge adds a seeded markup; the out-of-network allowance (1.1 times the Medicare amount) and the qualifying payment amount (0.95 times the in-network rate) are fictional factors; the plan designs are fictional amounts within the federal limits cited beside them (`reference-data/commercial/plan-designs.json`). |
| Service mix | From `reference-data/service-catalog.json` with editorial weights, to be fitted to public CMS utilization aggregates, never to any document. The commercial EOB's services come from `reference-data/commercial/service-catalog.json`, in the claim shapes each scenario names. |
| Error scenarios | Each cites the public rule it violates (`docs/error-taxonomy.md`) and the public source of its structure (`sources[]`, required). |

## Text of federal forms and model notices
The ABN and integrated denial notice print their CMS forms' preprinted text verbatim from CMS file snapshots, with no claimseed wording inside it, and the forms' real numbers: "Form CMS-R-131 (Exp. 03/31/2029)" and "Form Approved OMB No. 0938-0566" (ABN), "Form CMS 10003-NDMCP" and "OMB Approval 0938-0829 (Expires: 11/30/2027)" (denial notice), their Paperwork Reduction Act statements' CMS mailing address and their Medicare.gov accessibility address. Every page has the usual specimen band, watermark and metadata. The denial notice never prints its square-bracketed Medicaid text: every enrollee is Medicare-only. The MSN beside an ABN prints CMS's GA, GZ and GY messages verbatim from the CMS MSN message list and sample MSN. The good faith estimate and Part D EOB print no OMB number; the employer plan's denial letters print no OMB line. The Part D EOB names drugs by nonproprietary name only; their product and labeler names are on the checks' brand denylist. No form is filled in for anyone: names, dates, amounts and other values are generated.

## What contributors must never do
- Attach, link, paste or "describe from memory" any real statement, bill, notice or lab report — redacted or not, yours or not.
- Fit a distribution, a layout, a scenario or a degradation recipe to real documents.
- Add a real insurer's, pharmacy's or laboratory's name, logo, colors, boilerplate, phone number or address.
- Commit a PDF, image or any other binary file (the bundled fallback font is the only exception); example documents are
  rendered from seeds by CI and attached to releases.

## Markers
Every PDF carries `Subject: synthetic specimen, not a real document` in its metadata, a visible SYNTHETIC SPECIMEN
band on every page and a diagonal watermark; they are stamped into the finished PDF by `mergePdfs`, the single exit
point of every render function, so neither the CLI nor the library API can produce a document without them, and
no data object or template can remove them (the test suite proves both). Page images (the MCP server's previews,
since 0.2.0) are drawn from the stamped PDF, so the band and watermark are in their pixels, and each image file
carries the markers as well: PNG `tEXt` chunks, or an Exif ImageDescription and a comment in a JPEG, with the band text
and the Subject line (tests check the pixels and the file markers). Degraded copies (scan, fax, phone photo, low
resolution) are stamped after degradation: the degraded pages become an image-only PDF on which the band, watermark
and metadata are drawn like on any other output, so no recipe can blur, threshold or crop the markers away, and
their page images carry the same file markers (tests check the band and watermark pixels of every preset). A fax also
prints the watermark as a dot pattern after thresholding, so it stays visible if the page is made black and white
again (a test re-thresholds every fax page). An X12 835 remittance written beside a document is marked as test data (`ISA15` `T`), names a specimen sender,
receiver, payer and technical contact (strings written without access to any real document, in
`packages/core/data/x12/specimen-strings.json`; on the commercial EOB the payer is its fictional insurer followed by
`SPECIMEN - TEST ONLY`), carries no bank data, and uses identifiers that cannot be real or are recognisable sentinels
(the core README lists which). The layout variants of the itemized bill and the Medicare Advantage EOBs, and the
commercial EOB's two layouts, print claimseed's own wording (`data/<type>/labels.json`,
`data/commercial-eob/stock-content.json`) in claimseed's or the fictional insurers' own colors
(`data/commercial-eob/insurers.json`) and the bundled fonts, and carry the same band, watermark and metadata as every
other document. The watermark is drawn at 7% opacity, the lightest readable on every output with a margin; on a phone
photo copy the watermark drawn on top is at 14%, because the photo's soft focus, grain and uneven light take the most
from it. Tests hold the watermark and the band to contrast and reach floors on every document type, both insurers, the
provider's statements and every degraded preset.

## Public sources we build from
Printed text: the CMS sample Part B MSN, 45 CFR 92 Appendices A and B, the HHS 2024 sample nondiscrimination policy,
HealthCare.gov's language-assistance sentences and the Medicare.gov contact page (`packages/core/data/public-sources/`
holds the snapshots; `data/SOURCES.md` the sentence-level ledger). Layout structure: the CMS MSN and the CMS Part C EOB
model (42 CFR 422.111(k)). Amounts and parameters: the Medicare Physician Fee Schedule (RVU file and conversion
factor), the Clinical Laboratory Fee Schedule and the annual Part A/B parameters fact sheet. Rules: the Social Security
Act and 42 CFR provisions cited per scenario in `scenarios/*/*.json` and `docs/error-taxonomy.md`. The 835
remittance: its structure and Medicare usage from CMS's 835 companion guide and the Medicare Claims Processing Manual,
chapter 22; its claim adjustment group and reason code values from X12's code lists (x12.org/codes), as values only,
never their descriptions, by the maintainers' decision (X12 holds the copyright in its code lists and has not stated
whether the values alone need permission). The commercial EOB's text and layouts are claimseed's own; `packages/core/templates/commercial-eob/LINEAGE.md` records
what they follow. Content rules: 29 CFR 2560.503-1(g) and 29 CFR 2590.715-2719(b)(2)(ii)(E) (notices of denied or
reduced claims), 45 CFR 147.130 (preventive care), 45 CFR 149.110, 149.120, 149.410 and 149.420 and PHS Act 2799A-5(c)
(No Surprises Act protections and notice), and the CMS Uniform Glossary of Coverage and Medical Terms. Amounts and
limits: 2026 Medicare national amounts (CMS files); the Congressional Budget Office's January 2022 report on
commercial and Medicare prices; 45 CFR 156.130 and PHS Act 2707(b) (out-of-pocket limit); IRC 223(c)(2), Rev. Proc.
2025-19 and IRS Publication 969 (HSA-qualified plans); 45 CFR 147.126 (visit limits). Places: the Department of
Labor's November 2023 CLAS county data (no member's county is listed, so no language tagline is required). Federal forms and model notices: form CMS-R-131 (2026 edition) and its form instructions, with the Medicare Claims Processing Manual, chapter 30 (financial liability protections); form CMS-10003-NDMCP and its form instructions, with 42 CFR 422.566 to 422.590; 29 CFR 2560.503-1 and 29 CFR 2590.715-2719 for the employer plan's letters, and the ERISA alternative dispute resolution statement of 2560.503-1(j)(5)(iii), copied from the regulation; 45 CFR 149.610 and 149.620 and the CMS model good faith estimate; 42 CFR 423.128(e), 423.104, 423.120 and 423.782 and the CY 2026 model Part D EOB with its exhibits; the CMS MSN message list of July 30, 2026. Business-day deadlines: the federal holidays of 2026 and 2027 (5 U.S.C. 6103 and the Office of Personnel Management's lists). Nothing
else is used; a new source must be public-domain federal material and must be added to this list and to SOURCES.md.

## Codes and descriptions
Service lines carry CPT and HCPCS Level II code numbers with claimseed's own plain-language descriptions. Contributors
must write such descriptions fresh and short (under 70 characters); never paste text from the AMA CPT descriptors, the
AMA Consumer Friendly Descriptors, a hospital or payer price-transparency file, or the service descriptions printed on
a CMS sample notice. See NOTICE for the AMA and NUBC attributions.

## Acceptable use
claimseed output exists to test software. It must not be mailed, e-mailed, shown or given to Medicare beneficiaries,
patients or the public as a genuine notice, bill or statement; must not be submitted to any payer, agency or court;
and the specimen band, watermark and PDF metadata must not be removed from a document that is passed on. Release
assets are named `*-specimen.pdf` so they are not indexed as real notices. Forks that remove the markers are outside
this project.
