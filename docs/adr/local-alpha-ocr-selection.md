# ADR: Local Alpha OCR provider selection

- Status: accepted for supervised local Alpha
- Date: 2026-09-09

## Decision

The ASQ-3 extraction path uses the provider-neutral `OcrProvider` port and selects exactly one
startup-bound provider:

- `local` is the default and uses macOS Vision on the same machine;
- `aliyun` is optional and must be selected explicitly with dedicated credentials, an allowlisted
  endpoint, reviewed retention, family-data approval, and per-request browser consent.

There is no automatic local-to-cloud or cloud-to-local fallback. Generation-provider settings do not
enable OCR and OCR settings do not select a generation provider.

Local mode accepts JPEG/PNG plus a valid PDF of at most 20 pages. PDF pages are rendered transiently
at 200 DPI without reading embedded text. Cloud mode accepts JPEG/PNG only; it never receives a PDF or
locally rendered PDF page.

OCR evidence is reduced to conservative ASQ-3 field suggestions. It is not stored, never calculates
a result zone from a score, and cannot create, update, or confirm a report. A spouse must review the
ordinary complete form against the source and explicitly acknowledge that review before saving a
draft; wife confirmation remains a separate operation.

The later `qwen-document-ocr` capability is governed by
[`local-alpha-qwen-document-parser.md`](local-alpha-qwen-document-parser.md). It is a separate
source-layout parser, not another value of this startup-bound `OcrProvider` selection. Its
same-request fallback to local Vision therefore does not create an automatic `aliyun -> local` retry
inside this ADR's OCR-provider mode and never changes the selected chat provider.

## Consequences

Local testing requires macOS with the system Vision framework but no OCR credential or network
disclosure. Teams that later choose cloud OCR must accept an explicit operational and privacy review,
restart the Alpha in cloud mode, and use manual entry for PDFs. A provider failure leaves the form and
source available for manual completion instead of crossing the device boundary silently.
