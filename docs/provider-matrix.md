# Provider approval matrix

Status: draft; no external provider is generally approved for real family data in the default or
production composition.

The separate [supervised local real-text Alpha](runbooks/local-real-text-alpha.md) exposes a fixed
local catalog of OpenAI, MiniMax, Qwen, GLM and Kimi. A provider may be selected only after both
adults consent and the local administrator records the reviewed model, retention choice and
family-data approval in the owner-only provider vault. This is a local, `productionReady=false`
exception, not a general provider approval or evidence of region-specific routing or data
residency. Saving an API key or passing a synthetic connection test does not constitute approval.

Architecture constraint: production ASR and OCR must integrate mature reviewed
services through replaceable provider adapters. This project will not train,
host, or maintain its own speech-recognition or OCR models. The supervised Alpha may use the
macOS-owned Vision framework on the same machine; local project code remains limited
to safe media handling, native-framework invocation, deterministic field mapping, normalization,
minimum-necessary disclosure, output validation, confidence handling, audit, and conservative
fallback. Semantic document matching and direct document parsing are separate capabilities. The
former may send bounded recognized text to one selected generation provider; the latter has its own
selection and may send one explicitly acknowledged source image or PDF to fixed Qwen3.5-OCR. Neither changes
the conversation model or legacy OCR-provider selection. The phase-B2 unified intake follows the
single parser already selected by the husband/admin; it does not select or fail over to a different
cloud provider per document.

A second, narrower exception is composed only into the supervised Alpha's ASQ-3 and health-exam
preview routes: a local
Docling Serve process may run its `rapidocr` Chinese OCR plus accurate table/layout profile on the same
machine and normalize an admitted PDF/JPEG/PNG to `RawDocument v1`. The husband/admin selects
`docling_local` independently in the ASQ form, while the health page chooses it per preview; the exact
loopback Alpha constructs it and falls back only to the local Vision pipeline. The pinned v1.32.0 sidecar and generated non-PII canary completed on
2026-09-11 with provider version `1.10.0` and a content-free valid RawDocument summary. This exception
does not approve local OCR for production or establish representative family-report quality.
`child-health-exam/v1` is now durable only after a separate human source review and save; the
Docling/semantic preview itself remains transient and has no write authority.

| Capability                 | Candidate                                                       | Endpoint coordinate / region                                           | Retention                                                   | Timeout                         | Structured output                     | Real family data                                                                                                                                            |
| -------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generation                 | local deterministic mock                                        | local                                                                  | none                                                        | bounded                         | yes                                   | synthetic only                                                                                                                                              |
| Generation                 | OpenAI Responses `gpt-5.4-mini-2026-03-17`                      | `https://api.openai.com/v1/responses`; residency unapproved            | reviewed `none`/`contractual`; `store: false`               | bounded                         | strict JSON Schema                    | default/production blocked; supervised local Alpha only after exact review                                                                                  |
| Generation                 | MiniMax Chat Completions `MiniMax-M3`                           | `https://api.minimax.cn/v1/chat/completions`; not a residency claim    | reviewed `none`/`contractual`                               | bounded                         | JSON-only instruction + strict Zod    | default/production blocked; supervised local Alpha only after exact review                                                                                  |
| Generation                 | Qwen Chat Completions `qwen3.7-plus`                            | DashScope default endpoint or fixed Beijing workspace host             | reviewed `none`/`contractual`                               | bounded                         | JSON-only instruction + strict Zod    | default/production blocked; supervised local Alpha only after exact review                                                                                  |
| Generation                 | GLM Chat Completions `glm-5.2`                                  | `https://open.bigmodel.cn/api/paas/v4/chat/completions`; not residency | reviewed `none`/`contractual`                               | bounded                         | JSON-only instruction + strict Zod    | default/production blocked; supervised local Alpha only after exact review                                                                                  |
| Generation                 | Kimi Chat Completions `kimi-k3`                                 | `https://api.moonshot.cn/v1/chat/completions`; not a residency claim   | reviewed `none`/`contractual`                               | bounded                         | JSON-only instruction + strict Zod    | default/production blocked; supervised local Alpha only after exact review                                                                                  |
| Embedding                  | not selected                                                    | unknown                                                                | unknown                                                     | unknown                         | n/a                                   | blocked                                                                                                                                                     |
| Knowledge retrieval        | AnythingLLM + built-in LanceDB (ARM64 default)                  | local `http://127.0.0.1:3001/api/v1/workspace/:slug/vector-search`     | engine-managed; product stores only encrypted source note   | preview 15 s; conversation 4 s  | bounded chunk candidates              | supervised local C2 preview + conversation retrieval; public/authorized source documents only; no family source documents or default/production composition |
| Knowledge retrieval        | RAGFlow external engine (advanced option)                       | local `http://127.0.0.1:9380/api/v1/retrieval`                         | engine-managed; product stores only encrypted source note   | preview 15 s; conversation 4 s  | bounded chunk candidates              | supervised local C2 preview + conversation retrieval; public/authorized source documents only; no family source documents or default/production composition |
| ASR                        | Alibaba Cloud Intelligent Speech Interaction (preferred)        | cn-shanghai / cn-beijing / cn-shenzhen                                 | unreviewed                                                  | bounded                         | required                              | blocked                                                                                                                                                     |
| OCR                        | macOS Vision local adapter                                      | same supervised Mac; no network destination                            | none; transient                                             | bounded                         | field candidates                      | supervised local Alpha default only                                                                                                                         |
| OCR                        | Alibaba Cloud OCR `2021-07-07` RecognizeGeneral                 | allowlisted cn-hangzhou endpoint; residency unconfirmed                | reviewed `none`/`contractual`                               | bounded                         | field candidates                      | default/production blocked; Alpha only after independent approval                                                                                           |
| Document parsing           | `qwen-document-ocr` / `qwen3.5-ocr`                             | fixed native image endpoint or public/workspace Responses PDF endpoint | reuse reviewed Qwen `none`/`contractual`; PDF `store:false` | 90 s                            | field-tolerant `ocr_result.kv_result` | default/production blocked; supervised local Alpha only after Qwen approval, separate parser selection and source consent                                   |
| Document normalization     | `docling-serve` / `docling-standard-pipeline` + `rapidocr` `ch` | host `127.0.0.1:5002` → container `/v1/convert/file` on `5001`         | local transient; no parsing-derivative persistence          | preview 90 s; adapter max 120 s | strict `RawDocument v1`               | default/production blocked; supervised local ASQ-3 and health-exam preview; pinned non-PII canary passed, real-report quality unverified                    |
| Semantic document matching | selected OpenAI, MiniMax, Qwen, GLM or Kimi generation adapter  | exact endpoint/model of the selected provider snapshot                 | reviewed `none`/`contractual`                               | bounded                         | strict evidence-grounded JSON         | default/production blocked; supervised local Alpha only after provider approval and per-request recognized-text consent                                     |
| Document intake routing    | local `local-document-intake-v1` schema adapters                | same-process; reuses one parser result                                 | request-local; optional user-downloaded feedback            | within parser request           | typed route, field value and evidence | supervised local Alpha only; no provider choice, no database write, unknown routes remain manual                                                            |
| Web retrieval              | not selected                                                    | unknown                                                                | snapshot required                                           | bounded                         | required                              | blocked                                                                                                                                                     |

Approval requires contractual region/data-processing review, retention controls, failure behavior, cost limits, and a dated owner decision. API keys alone do not constitute approval.

For ASR, OCR, and document parsing, approval additionally requires a synthetic Chinese contract
evaluation covering critical numbers, bounded evidence behavior, and any coordinates/confidence the
selected provider actually exposes. If
no mature cloud candidate passes, the corresponding feature remains disabled;
an in-house recognition engine is not a fallback option for this MVP.

Implementation references: OpenAI/media evidence last verified on 2026-08-25; local Alpha catalog and
OCR/semantic document-prefill composition updated on 2026-09-09; Qwen3.5-OCR protocol and non-PII
public-endpoint interoperability checked on 2026-09-10; RawDocument/Docling injected contract added on
2026-09-11 and then connected to the exact local Alpha ASQ-3 preview with a pinned sidecar lifecycle,
three-choice parser selector, transient RawDocument-to-ASQ bridge, and local-only fallback. The same
day, the actual pinned sidecar returned provider version `1.10.0` and a valid content-free RawDocument
for a generated 2,590-byte PNG: one page, three elements, three text elements, 48 characters, and zero
tables. On 2026-09-13, `child-health-exam/v1` added a separate transient RawDocument/OCR mapper and Web
preview. The following lifecycle slice added encrypted, human-reviewed draft/confirmation storage and
a minimal latest-confirmed conversation projection; neither change sends originals to a generation
provider. The 2026-09-20 phase-B boundary now classifies child development, growth measurements and
teething interpretation as health-related and does not read the health repository for ordinary
requests. On 2026-09-21, `alpha:web` added a local-only experiment switch that defaults health answers
on and can be explicitly disabled at startup; only an explicit health intent may receive the minimal
projection. Its exact exam ID/version and generation-use flag stay inside the encrypted turn envelope,
and only a redacted version badge reaches the Web UI. On the same date, phase B2 added a same-process intake contract that
parses one source once, reuses the resulting evidence across the ASQ-3 and health adapters, and returns
only a review preview. It introduces no new provider or automatic provider fallback. No user report
was used for automated verification. The same date's basic-profile timeline change adds only
`observationDate` and derived `observationAgeMonths` to the already approved minimal child-profile
projection. It sends neither birth date nor older revisions; provider instructions must not present
an older stage's interests or routine as current facts. Post-creation identity correction and dated
observation maintenance use separate local mutation contracts; this changes no provider field or
disclosure boundary.

On 2026-09-22, C1 first implemented Apache-2.0 RAGFlow, then selected MIT-licensed AnythingLLM as the
ARM64 local default while keeping RAGFlow as an advanced option. AnythingLLM uses the official
Workspace `vector-search` API at fixed loopback and its built-in LanceDB; RAGFlow keeps its official
`/api/v1/retrieval` adapter and Dataset checks. The WebUI stores one selected engine/target and
redacted credential, runs a synthetic test, and previews bounded chunks. On 2026-09-24, C2 also made
the selected fixed-loopback engine available to model-required conversation turns after local safety,
permission and deterministic policy gates. The Agent requests at most four candidates with a four-second
deadline, treats their bounded bodies as untrusted references, and never lets them become baby facts or
actions. Retrieval failure or no match does not block generation. Local code appends the actual document
names and similarities—or an explicit unavailable/no-match note—to the encrypted reply; candidate bodies,
queries and upstream errors are not separately persisted. Child reports, profiles, conversations and notes
remain in the product database and must never be uploaded as knowledge documents. The external documents
are not product knowledge versions or approved citations. A dedicated digest-pinned AnythingLLM Compose
profile is available, but neither engine is an implicit `alpha:web` dependency. See
[the current selection ADR](adr/local-knowledge-engine-selection.md) and
[the initial RAGFlow evaluation](adr/ragflow-knowledge-engine-selection.md).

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
  fence may be removed before the same strict schema validation. A JSON parse/schema mismatch may
  trigger exactly one same-provider format-repair attempt inside the original timeout; the rejected
  body is neither replayed into the prompt nor persisted, validation stays strict, and a second
  mismatch uses the local fallback without switching vendors.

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
  JPEG/PNG input. It is selected only at startup, requires dedicated credentials and independent
  family-data approval, and every Web request requires disclosure consent. PDF/BMP bytes are rejected
  before the cloud adapter and there is no automatic provider fallback.
- The Alpha's default `macos-vision-ocr` adapter sends source bytes only to an `xcrun swift` child over
  stdin with a sanitized environment. It accepts JPEG/PNG and renders at most 20 PDF pages in memory at
  200 DPI; it neither reads embedded PDF text nor persists rendered pages. Local OCR means the original
  file and rendered pages stay on that Mac. It does **not** mean an explicitly requested semantic step
  is local: bounded recognized lines are sent to the currently selected cloud generation provider only
  after separate per-request consent.

- `RawDocument v1` is a separate provider-neutral document boundary, not an extension of the ASQ-3
  business candidate schema. It accepts one inline PDF/JPEG/PNG, preserves contiguous pages, canonical
  reading-order text/table elements, cells/spans/header flags, normalized top-left locations, and only
  upstream-compatible confidence. It carries no provider-native graph, original filename, product
  identity, document kind, form, command, or storage destination.
- The initial `docling-serve` adapter accepts at most 20 MiB, bounds the JSON response at 32 MiB and the
  normalized document at 100 pages, and calls only `http://127.0.0.1:5002/v1/convert/file` by default
  or the same exact path on a numeric IPv4/IPv6 loopback coordinate. It posts a fixed non-user filename,
  requests JSON, `do_ocr=true`, `ocr_preset=rapidocr`, `ocr_lang=ch`, accurate table mode, placeholder
  image export, and abort-on-error. Redirects, credentials, remote document URLs, partial results,
  invalid geometry/tables, oversized output, timeout, and cancellation fail through fixed errors.
  Source bytes cross the Node/sidecar process boundary but do not leave the device according to this
  adapter contract. The product-level ASQ source remains capped at 8 MiB and its existing
  filename/MIME/signature admission still applies.

- The repository-owned sidecar profile pins Docling Serve CPU `v1.32.0` by immutable digest
  `sha256:576fc2074ac77bcfbf3fe27633aa0dd89b452a170b2cd31689c8751e94d60f7a`, publishes
  only host `127.0.0.1:5002` to container port `5001`, gives it a dedicated bridge network, no
  product credential/host source
  volume, a read-only root plus tmpfs, and disables UI, remote services, plugins, custom model
  configuration and artifact storage. `alpha:docling:up` waits for `/ready` and a generated in-memory
  non-PII PNG conversion; `doctor`, `canary`, and `down` are explicit attended commands. The bridge is
  not an outbound firewall; local-only processing instead depends on disabled remote/plugin/custom
  paths and a request that contains no remote URL. Image pull is
  an operator setup action. A document request never installs, pulls, downloads models, fetches a URL,
  or retries. On 2026-09-11 these controls also reached the actual pinned sidecar with the non-PII
  canary described above; that proves minimum request/response interoperability only.

- The app-internal compatibility bridge now projects ordered RawDocument text/table evidence into the
  existing deterministic ASQ mapper and optional evidence-grounded understanding pass for the exact
  ASQ preview route. It remains transient, retains source element/cell associations, has no repository
  authority, and is not a generic Business Schema. `docling_local` is independently selected in the
  owner-only vault; applying the selection does not parse a file. Each recognition may separately ask
  whether bounded recognized evidence can reach the currently selected generation provider. Docling
  failure is labeled and invokes local Vision once, never another cloud parser. Synthetic evidence
  preserves `[60, 50, 50, 40, 40]`; health-exam shapes remain zero ASQ candidates/`unknown` inside that
  ASQ-specific mapper.

- A separate `child-health-exam/v1` Business Schema mapper consumes the same transient OCR or
  RawDocument evidence for the health preview. Its code-owned aliases, types, units and bounds cover
  exam date, month age, height/length, weight, head circumference, tooth count, printed assessment and
  follow-up date. The selected generation provider may map unregistered synonyms only after
  per-request recognized-text consent and literal evidence checks. The original never enters that
  generation request. A later explicit, source-reviewed save may persist the corrected source/fields;
  new ordinary conversation requests may receive only the latest confirmed exam date, age, height,
  weight and optional head circumference/tooth count. Filename, source, assessment, follow-up date,
  parser evidence, drafts and inactive records stay out of generation input.

- Direct Qwen document parsing is provider ID `qwen-document-ocr`, fixed model `qwen3.5-ocr`, and the
  `key_information_extraction` task. The image endpoint is fixed to
  `https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`; a validated
  workspace ID derives only the fixed
  `https://{workspaceId}.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`
  endpoint. The image composition applies a conservative product limit of 7 MiB to one
  JPEG/PNG so its encoded image, schema, and envelope remain within the adapter's 10 MiB request
  budget; this is not a Qwen published maximum. KIE uses a flat code-owned schema with
  `document_type`, `document_title`, and stable business-semantic snake-case field keys such as
  `assessment_date`, `communication_score`, and `personal_social_result`. Schema values use concrete
  Chinese field descriptions, require the exact type ID or `unknown`, request the title verbatim,
  require numeric-only scores, result wording without a score, and `null` when missing;
  the built-in message content contains only the admitted source. Missing/extra keys are safe, and each expected field is normalized and
  validated independently so one bad field remains missing without discarding unrelated valid
  suggestions. Narrow local normalization covers scalar strings, printed Chinese/English result wording,
  dates, and questionnaire-month expressions before the existing type/range/allowlist checks. For the
  observed PDF response drift, both score and result may be recovered from either same-domain scalar
  only when the complete raw contains exactly one bounded numeric token and one unambiguous result
  phrase; both retain that raw as provider-attested evidence. Multiple numbers, no phrase, or conflicting
  phrases remain missing, and a result is never calculated from thresholds. An interval may be recovered
  only from one unique month-qualified number in the title. Its response has no field bounding boxes or independently grounded quotes, so the adapter
  reports `page=1` for a single image and `page=null` for PDF, explicitly unavailable coordinates, and
  only the raw returned value as provider-attested evidence.
  The provider-neutral `recognizedText` is the deduplicated corpus of bounded Responses auxiliary
  `processed_text`, those values, and the returned title, not an independent check against source
  pixels. `processed_text` may merely render fenced KIE JSON; it is not guaranteed full-document OCR
  and cannot replace per-field evidence validation. The PDF composition
  accepts one report PDF up to 8 MiB and posts its original bytes to the fixed public or workspace
  `/compatible-mode/v1/responses` endpoint as fixed-name `asq3-report.pdf`
  `input_file.file_data` with a `data:application/pdf;base64,...` value and `store:false`. It sends no
  user filename and creates no rendered page, OSS object, public URL, provider file resource, or local
  temporary file. Invalid wrappers/envelopes still fail closed; extra destinations and inferred zones are not
  executed or persisted. The parser reuses the
  configured Qwen credential and
  `approvedForFamilyData` review, but has selection and per-request original-byte consent separate from
  chat and legacy OCR. Failure may invoke only geometry-aware local Vision in the same request; it
  never resends the source to another cloud or automatically invokes the selected chat model. See the
  official
  [Qwen-OCR API reference](https://help.aliyun.com/en/model-studio/qwen-vl-ocr-api-reference) and
  [model guide](https://help.aliyun.com/en/model-studio/qwen-vl-ocr). The native PDF branch additionally
  follows the [Responses API reference](https://help.aliyun.com/en/model-studio/qwen-api-via-openai-responses)
  subject to the documented interoperability caveat below.
  Automated verification uses injected transport and synthetic fixtures. A separately attended,
  non-PII live canary confirmed that the public endpoint/API key accepted the official minimal
  image-only and image-plus-text shapes; it also showed the former opaque 26-key schema returning an
  empty `kv_result`, while semantic keys extracted the synthetic ASQ-3 date and five scores. No user
  report was sent. This verifies public request-shape interoperability, not production approval or real
  family-report end-to-end quality.
  On 2026-09-11, a separate attended non-PII synthetic PDF canary exercised the exact Responses
  `file_data` plus semantic KIE envelope and returned HTTP 200. The complete application bridge
  classified `asq3_report` and produced all twelve candidates: 20 months, 2026-09-10,
  `60/50/50/40/40`, and five explicit `Above Cutoff -> on_schedule` results; every PDF evidence page
  was `null`. Later non-PII probing observed an empty score and same-domain result
  `60 Above Cutoff`, while `processed_text` rendered fenced KIE JSON; the bounded bidirectional recovery
  rules above accept only one-number, one-result raw values. Alibaba
  Cloud documents PDF Responses input through `file_url` and documents KIE/result schemas, but its
  current reference does not list PDF `file_data` or this exact combined envelope; the result is
  time-bounded Alpha interoperability evidence that may stop working upstream. The service
  cannot reliably preflight the documented ten-page limit for a non-`document_parsing` task, so an
  upstream rejection is sanitized and falls back to local Vision with the original PDF.
  Code may recognize an ASQ-3 summary title across bounded line breaks and full-width hyphens without
  trusting provider type. If type/title are unusable, routing requires at least one grounded month/date
  anchor plus reliable grounded scores from at least three distinct domains. Ordinary examinations,
  weaker structures, repeated fields from fewer domains, and malformed evidence remain `unknown`.

- The ASQ semantic matcher accepts only `asq3_report | unknown` and existing ASQ-3 fields; the separate
  health matcher accepts only `child_health_exam | unknown` and fields registered in
  `child-health-exam/v1`. The
  model never receives source bytes, file names, stable family/report coordinates, conversation history,
  tools, or a persistence destination. Code maps validated `asq3_report` results only to the logical
  `asq3_report_draft` form; `unknown` has no destination. Raw OCR lines, prompts, and raw model output are
  transient, the model cannot write the database, and an ordinary reviewed draft is saved only after a
  separate user action. A semantic failure retains deterministic OCR suggestions and manual entry. The
  request never retries through another generation provider. Health-exam extraction remains
  preview-only, but a separate explicit user action can save a reviewed encrypted draft for wife
  confirmation, retained history, descriptive measurement comparison and minimal latest-confirmed
  answer context.

The presence of adapter code, a vault entry, a successful connection test or credentials does not
approve any provider. In the default and production composition,
`GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA`,
`ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA` and `ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA` remain false until the
applicable family-data review is dated and signed. The dynamic Alpha stores a per-provider reviewed
retention choice and explicit family-data approval in its local vault; that setting does not approve
ASR, OCR, another provider, another model, another household, or production use. Only the selected
provider receives a new semantic-analysis request. Conversation generation separately binds one
provider/model at the first turn and may reuse only its own bounded same-provider history. Direct Qwen
document parsing has a third capability-scoped selection and reuses the existing reviewed Qwen entry;
it does not create a second parser approval. None of these paths changes another selection or retries
through another vendor implicitly.

The OpenAI smoke Project must use an independently scoped service-account key,
exact-model allowlist, hosted-tools denial, low request/token limits, and spend
alert/hard limit. Those controls authorize only the fixed public synthetic
campaign; they do not create a general real-family-data approval or replace the supervised Alpha's
per-run review. OpenAI exposes
Project retention, model permissions, rate limits, service accounts, spend alerts,
and hard spend limits as separate controls in its
[official Projects API](https://developers.openai.com/api/reference/typescript/resources/admin/subresources/organization/subresources/projects).
