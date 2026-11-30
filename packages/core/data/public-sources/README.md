# Public-source snapshots

Text of the public federal documents that claimseed's stock content quotes, captured verbatim (page text, or text extracted by the method its first line names, such as pdf.js or pdftotext) on the date in each file's first line, with the source URL. They are the reference for `scripts/verify-stock-sources.js`, which checks that every sentence of six or more words in the stock files, scenario notes and generator strings is either present here or listed in `data/original-sentences.json`. All are works of the United States Government (CMS, HHS, the Code of Federal Regulations) and not subject to copyright. Every edit is listed in its file's first line. In the sample MSN the edits are redactions marked in square brackets: a real Medigap insurer's name, the sample's provider name/phone/practice/address, the sample beneficiary's name, and two CPT-style service descriptions (descriptor text is AMA-copyrighted material inside a government document and is not reused). In the MSN message list, only ten rows are kept (the full list names a Medicare contractor) and two whitespace trims are made. Each file's first line names its source URL and, for a downloaded original, that file's sha256. They are reference material for the provenance check, never rendered and not part of the npm package.


| File | Source | sha256 of the original download |
| --- | --- | --- |
| cms-sample-part-b-msn-hhs.txt | https://www.hhs.gov/guidance/sites/default/files/hhs-guidance-documents/CMS/Sample-Part-B-Medicare-Summary-Notice.pdf | not recorded (snapshot taken for claimseed 0.8.0) |
| hhs-1557-appendices-and-sample-policy.txt | 45 CFR 92 App. A and B (eCFR, 2019-01-01 point in time) and https://www.hhs.gov/sites/default/files/1557-sample-nondiscrimination-policy.pdf | not recorded (snapshot taken for claimseed 0.8.0) |
| cms-healthcare-gov-language-resources.txt | https://www.healthcare.gov/language-resource/ | not recorded (snapshot taken for claimseed 0.8.0) |
| cms-medicare-gov-talk-to-someone.txt | https://www.medicare.gov/talk-to-someone | not recorded (snapshot taken for claimseed 0.8.0) |
| cms-r-131-2026.txt | https://www.cms.gov/medicare/medicare-general-information/bni/downloads/abn-forms-english-and-spanish-incl-large-print.zip | in the file's first line |
| cms-10003-ndmcp.txt | https://www.cms.gov/files/zip/integrated-denial-notice-form-pdf-word-eff-jan-2025.zip | in the file's first line |
| cms-partd-eob-model-2026.txt | https://www.cms.gov/files/zip/cy-2026-part-d-eob.zip | in the file's first line |
| cms-msn-messages-2026-07-30.txt | https://www.cms.gov/files/document/complete-msn-message-list-07-30-26.xlsx | in the file's first line |
| cms-gfe-model.txt | https://www.cms.gov/files/document/good-faith-estimate-example.pdf | in the file's first line |
| ecfr-29cfr2560-503-1-j5iii.txt | https://www.ecfr.gov/current/title-29/subtitle-B/chapter-XXV/subchapter-G/part-2560/section-2560.503-1 | none: no file downloaded; three copies agree; checked by eye against eCFR before a release |
