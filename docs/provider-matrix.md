# Provider approval matrix

Status: draft; no external provider is generally approved for real family data in the default or
production composition.

The separate [supervised local real-text Alpha](runbooks/local-real-text-alpha.md) exposes a fixed
local catalog of OpenAI, MiniMax, Qwen, GLM and Kimi. A provider may be selected only after both
adults consent and the local administrator records the reviewed model, retention choice and
family-data approval in the owner-only provider vault. This is a local, `productionReady=false`
exception, not a general provider approval or evidence of region-specific routing or data
residency. Saving an API key or passing a synthetic connection test does not constitute approval.

Architecture constraint: production ASR and OCR must integrate mature cloud
services through replaceable provider adapters. This project will not train,
host, or maintain its own speech-recognition or OCR models. Local code is limited
to safe media handling, deterministic native-text parsing, normalization,
minimum-necessary disclosure, output validation, confidence handling, audit,
and conservative fallback.

| Capability    | Candidate                                                   | Endpoint coordinate / region                                           | Retention                                     | Timeout | Structured output                  | Real family data                                                           |
| ------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------- | ------- | ---------------------------------- | -------------------------------------------------------------------------- |
| Generation    | local deterministic mock                                    | local                                                                  | none                                          | bounded | yes                                | synthetic only                                                             |
| Generation    | OpenAI Responses `gpt-5.4-mini-2026-03-17`                  | `https://api.openai.com/v1/responses`; residency unapproved            | reviewed `none`/`contractual`; `store: false` | bounded | strict JSON Schema                 | default/production blocked; supervised local Alpha only after exact review |
| Generation    | MiniMax Chat Completions `MiniMax-M3`                       | `https://api.minimax.cn/v1/chat/completions`; not a residency claim    | reviewed `none`/`contractual`                 | bounded | JSON-only instruction + strict Zod | default/production blocked; supervised local Alpha only after exact review |
| Generation    | Qwen Chat Completions `qwen3.7-plus`                        | DashScope default endpoint or fixed Beijing workspace host             | reviewed `none`/`contractual`                 | bounded | JSON-only instruction + strict Zod | default/production blocked; supervised local Alpha only after exact review |
| Generation    | GLM Chat Completions `glm-5.2`                              | `https://open.bigmodel.cn/api/paas/v4/chat/completions`; not residency | reviewed `none`/`contractual`                 | bounded | JSON-only instruction + strict Zod | default/production blocked; supervised local Alpha only after exact review |
| Generation    | Kimi Chat Completions `kimi-k3`                             | `https://api.moonshot.cn/v1/chat/completions`; not a residency claim   | reviewed `none`/`contractual`                 | bounded | JSON-only instruction + strict Zod | default/production blocked; supervised local Alpha only after exact review |
| Embedding     | not selected                                                | unknown                                                                | unknown                                       | unknown | n/a                                | blocked                                                                    |
| ASR           | Alibaba Cloud Intelligent Speech Interaction (preferred)    | cn-shanghai / cn-beijing / cn-shenzhen                                 | unreviewed                                    | bounded | required                           | blocked                                                                    |
| OCR           | Alibaba Cloud OCR `2021-07-07` RecognizeGeneral (preferred) | cn-hangzhou endpoint; residency unconfirmed                            | unreviewed                                    | bounded | required                           | blocked                                                                    |
| Web retrieval | not selected                                                | unknown                                                                | snapshot required                             | bounded | required                           | blocked                                                                    |

Approval requires contractual region/data-processing review, retention controls, failure behavior, cost limits, and a dated owner decision. API keys alone do not constitute approval.

For ASR and OCR, approval additionally requires a synthetic Chinese contract
evaluation covering critical numbers or field-level coordinates/confidence. If
no mature cloud candidate passes, the corresponding feature remains disabled;
an in-house recognition engine is not a fallback option for this MVP.

Implementation references: OpenAI/media evidence last verified on 2026-08-25; local Alpha catalog
updated on 2026-09-04.

- The local Alpha catalog is code-owned. The Qwen default destination is
  `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions`; an optional strictly
  validated workspace ID changes it only to
  `https://{workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions`. The UI
  cannot set an arbitrary URL or header for any provider. MiniMax, Qwen, GLM and Kimi use the common
  bounded Chat Completions subset, provider-specific disabled/low-thinking controls, no streaming
  or tools, and strict local output validation. One request snapshots exactly one provider; an
  error uses the local fallback and never calls another vendor. MiniMax additionally uses a fixed
  low temperature plus a complete output-shape example because its selected M3 Chat path has no
  protocol-level JSON Schema guarantee; only a whole documented thinking wrapper or whole JSON
  fence may be removed before the same strict schema validation, without a repair call.

- OpenAI documents the pinned `gpt-5.4-mini-2026-03-17` snapshot as supporting
  the Responses API and Structured Outputs. The repository-owned approval is
  deliberately narrower: fixed endpoint, no tools or streaming, `store: false`,
  one code-reviewed public synthetic input, strict output validation, and an
  isolated test-only live-key profile. Each protected GitHub Environment approval
  creates a new campaign with at most one call and requires
  `GITHUB_RUN_ATTEMPT=1`; a different call requires a new dispatch and approval.
  The evidence binds commit/run/attempt/kill epoch plus fixture and request-contract
  digests without retaining prompt or answer text. The private repository currently
  lacks the required protected-main/Environment approval controls, so that protected
  synthetic-smoke execution is blocked and has no accepted green. `openai-default` /
  `provider_default` are descriptive attestations, not a data-residency or retention approval for
  family data, and
  request `store: false` is not evidence of Project/Organization zero retention.
  See the
  [fixed-synthetic cloud-smoke runbook](runbooks/openai-synthetic-cloud-smoke.md).

- Alibaba Cloud short-sentence ASR uses an HTTPS binary upload with a short-lived
  NLS token and a region-specific endpoint. The adapter accepts only the documented
  short-audio formats, sample rates, duration, and size limits.
- Alibaba Cloud OCR uses the `2021-07-07` SDK and `RecognizeGeneral` with binary
  image input. The adapter retains returned word coordinates and confidence when
  available.

The presence of adapter code, a vault entry, a successful connection test or credentials does not
approve any provider. In the default and production composition,
`GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA`,
`ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA` and `ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA` remain false until the
applicable family-data review is dated and signed. The dynamic Alpha stores a per-provider reviewed
retention choice and explicit family-data approval in its local vault; that setting does not approve
ASR, OCR, another provider, another model, another household, or production use. Only the selected
provider receives the next current request. Until provider provenance is persisted per turn, this
dynamic mode sends no earlier turn text as provider context.

The OpenAI smoke Project must use an independently scoped service-account key,
exact-model allowlist, hosted-tools denial, low request/token limits, and spend
alert/hard limit. Those controls authorize only the fixed public synthetic
campaign; they do not create a general real-family-data approval or replace the supervised Alpha's
per-run review. OpenAI exposes
Project retention, model permissions, rate limits, service accounts, spend alerts,
and hard spend limits as separate controls in its
[official Projects API](https://developers.openai.com/api/reference/typescript/resources/admin/subresources/organization/subresources/projects).
