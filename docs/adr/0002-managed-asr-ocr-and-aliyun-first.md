# ADR 0002: Managed ASR/OCR with Alibaba Cloud as the preferred adapter

- Status: accepted
- Decision date: 2026-08-14
- Owner: product owner
- Review trigger: provider region/retention decision, material API change, or failed synthetic quality gate

## Context

Voice messages and scanned child documents require mature recognition quality,
operational reliability, and provider accountability. Training and operating
speech-recognition or OCR models is outside the MVP's product value and would add
an unsafe, difficult-to-evaluate subsystem.

The product owner prefers Alibaba Cloud services and wants credentials and
endpoints to remain configurable after the adapter implementation is complete.

## Decision

The MVP will integrate managed cloud recognition services behind the existing
provider boundary and will not train, host, or maintain an in-house ASR or OCR
engine.

- Alibaba Cloud Intelligent Speech Interaction short-sentence recognition is the
  preferred first `SpeechProvider` adapter. It uses server-side HTTPS binary
  upload, a short-lived NLS token, and an explicitly selected mainland China
  region.
- Alibaba Cloud OCR `2021-07-07` `RecognizeGeneral` is the preferred first
  `OcrProvider` adapter. It uses the official SDK with binary image input and
  retains returned word coordinates and confidence values.
- Native PDF/DOCX text parsing may remain local because it is deterministic
  parsing, not an OCR recognition engine.
- Provider choice remains configuration-driven so a different approved mature
  cloud service can replace Alibaba Cloud without changing domain logic.

Official interface references:

- [Alibaba Cloud short-sentence recognition REST API](https://help.aliyun.com/zh/isi/developer-reference/restful-api-2)
- [Alibaba Cloud NLS regions and endpoints](https://help.aliyun.com/zh/isi/product-overview/regions-and-domain-names)
- [Alibaba Cloud RecognizeGeneral OCR API](https://help.aliyun.com/en/ocr/developer-reference/api-ocr-api-2021-07-07-recognizegeneral)

## Configuration and release gates

No credential is committed to the repository. Runtime configuration supplies a
least-privilege RAM AccessKey, NLS project AppKey, approved endpoints, and
retention classification. ASR and OCR each have an independent feature flag and
an independent family-data approval flag.

Adapter code, a valid AccessKey, or a successful synthetic call does not approve
real family data. Production remains fail-closed until the provider matrix records
region, contractual retention, data processing, cost, quality results, owner, and
review date.

## Consequences

- The repository owns media validation, format normalization, data minimization,
  typed provider contracts, output validation, confidence handling, audit,
  timeout/retry classification, and safe fallback.
- Alibaba Cloud owns recognition-model training, serving, and model operations.
- If Alibaba Cloud fails the P0 approval or synthetic Chinese quality threshold,
  the feature stays disabled while another mature cloud adapter is evaluated.
  Building an in-house recognition engine is not the fallback for this MVP.
- Live credential and real-family-data tests are intentionally absent until the
  external approval gates are complete.
