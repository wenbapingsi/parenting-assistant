# Provider approval matrix

Status: draft; real family data is not approved for any external provider.

Architecture constraint: production ASR and OCR must integrate mature cloud
services through replaceable provider adapters. This project will not train,
host, or maintain its own speech-recognition or OCR models. Local code is limited
to safe media handling, deterministic native-text parsing, normalization,
minimum-necessary disclosure, output validation, confidence handling, audit,
and conservative fallback.

| Capability    | Candidate                                                   | Region                                      | Retention         | Timeout | Structured output | Real family data |
| ------------- | ----------------------------------------------------------- | ------------------------------------------- | ----------------- | ------- | ----------------- | ---------------- |
| Generation    | local deterministic mock                                    | local                                       | none              | bounded | yes               | synthetic only   |
| Embedding     | not selected                                                | unknown                                     | unknown           | unknown | n/a               | blocked          |
| ASR           | Alibaba Cloud Intelligent Speech Interaction (preferred)    | cn-shanghai / cn-beijing / cn-shenzhen      | unreviewed        | bounded | required          | blocked          |
| OCR           | Alibaba Cloud OCR `2021-07-07` RecognizeGeneral (preferred) | cn-hangzhou endpoint; residency unconfirmed | unreviewed        | bounded | required          | blocked          |
| Web retrieval | not selected                                                | unknown                                     | snapshot required | bounded | required          | blocked          |

Approval requires contractual region/data-processing review, retention controls, failure behavior, cost limits, and a dated owner decision. API keys alone do not constitute approval.

For ASR and OCR, approval additionally requires a synthetic Chinese contract
evaluation covering critical numbers or field-level coordinates/confidence. If
no mature cloud candidate passes, the corresponding feature remains disabled;
an in-house recognition engine is not a fallback option for this MVP.

Implementation references verified on 2026-08-14:

- Alibaba Cloud short-sentence ASR uses an HTTPS binary upload with a short-lived
  NLS token and a region-specific endpoint. The adapter accepts only the documented
  short-audio formats, sample rates, duration, and size limits.
- Alibaba Cloud OCR uses the `2021-07-07` SDK and `RecognizeGeneral` with binary
  image input. The adapter retains returned word coordinates and confidence when
  available.

The presence of adapter code or credentials does not approve either provider.
`ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA` and
`ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA` remain false until the family-data review is
dated and signed.
