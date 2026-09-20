## 1. Contracts and provider adapter — `local-alpha-qwen-document-parser`

- [x] 1.1 Define a provider-neutral, abortable document-parser port with bounded code-owned document
      type/field specs, source/media limits, redacted metadata, and no repository capability; keep the
      local Alpha caller's registry ASQ-3-only
- [x] 1.2 Implement provider ID `qwen-document-ocr` with the fixed Qwen3.5-OCR native DashScope
      endpoint and `key_information_extraction` task, one request, single-page JPEG/PNG input of at
      most 7 MiB, flat KIE aliases, strict `ocr_result.kv_result` validation, sanitized errors, and no
      redirects or repair/cloud fallback
- [x] 1.3 Add injected-transport synthetic tests for exact request shape, ASQ-3 extraction, unknown
      documents, malformed/extra/overlong fields, timeout/cancellation, sanitized failures, and buffer
      cleanup without a live family-document call

## 2. Independent selection and disclosure — `local-alpha-provider-admin`

- [x] 2.1 Add redacted document-parser selected/available state independently from chat-provider
      selection while reusing the backward-readable owner-only Qwen credential, retention choice, and
      `approvedForFamilyData` state
- [x] 2.2 Restrict underlying Qwen configuration and parser selection to the active husband/admin; keep
      both spouses' projections secret-free and prevent browser-supplied endpoints, models, tasks,
      headers, or unknown parser IDs
- [x] 2.3 Require fresh source-byte disclosure consent for each family parse and prove that preview,
      selection, ordinary save, lifecycle operations, cancelled consent, and synthetic tests never send
      the selected family source
- [x] 2.4 Prove that changing chat selection does not change parser selection, changing parser selection
      does not affect conversation bindings, and an in-flight parse keeps one configuration snapshot

## 3. ASQ-3 orchestration and local fallback — `local-alpha-asq3-guided-workflow`

- [x] 3.1 Compose explicit cloud parsing into the ASQ-3 preview path, normalize accepted results into the
      existing candidate schema, and retain code-owned `asq3_report -> asq3_report_draft` routing
- [x] 3.2 Reconstruct local OCR table rows from bounded page geometry and cover the real summary-title,
      completion-date, five domain, duplicate-score, printed-zone, and `个人-社会` OCR-variant shapes
- [x] 3.3 On Qwen admission/transport/output failure, invoke only local OCR in the same request, preserve
      the cloud failure plus local provenance, and never automatically call a second OCR/parser cloud;
      after either Qwen success or local fallback, allow only the separately disclosed, selected-provider
      recognized-text semantic stage when that request carries fresh semantic consent
- [x] 3.4 Preserve empty-field-only prefill, manual corrections, source-review reset, source/version/
      identity/session/request stale rejection, and zero persistence during parsing/fallback
- [x] 3.5 Keep PDF and over-parser-limit images on the local OCR/manual path without partial upload,
      rendered-page cloud disclosure, or a temporary public URL

## 4. Web UI and documentation — `local-real-text-alpha`

- [x] 4.1 Expose separate chat-model and document-parser selection/status, with a clear fixed Qwen3.5-OCR
      identity, reused Qwen configuration state, and no API-key reflection
- [x] 4.2 Before each cloud parse, state that the original source bytes leave the Mac; afterward, label
      Qwen success, cloud-parser failure with local fallback, and complete manual fallback truthfully
- [x] 4.3 Update README, product architecture, provider matrix, data-retention policy, implementation
      traceability, ADR, and local Alpha runbook without claiming health-report or production support
- [x] 4.4 Run formatting, typecheck, lint, focused/full tests, strict OpenSpec validation, and an
      attended synthetic browser exercise; do not call Qwen with the user's real report as test data
- [x] 4.5 Move the one canonical document-parser selector into the ASQ-3 form immediately before its
      OCR assistance card; keep local and unavailable-cloud choices visible with truthful readiness,
      enforce husband/admin mutation and wife read-only behavior, and prove selection/configuration
      changes never start OCR or upload source bytes
- [x] 4.6 Exercise the public endpoint with an attended non-PII synthetic/official canary, replace the
      empty-result 26-key opaque KIE schema with stable semantic snake-case keys and image-only message
      content, accept partial/extra results through per-field normalization and validation, extend the
      parser timeout to 90 seconds, expose only allowlisted failure reasons in the Web UI, and retain
      manual review/no-persistence boundaries without using the user's report

## 5. Native PDF Responses channel

- [x] 5.1 Extend the fixed Qwen adapter with an `application/pdf` branch that posts the admitted bytes
      under the fixed filename `asq3-report.pdf` as a `data:application/pdf;base64,...`
      `input_file.file_data` item to the code-owned public or workspace
      `/compatible-mode/v1/responses` endpoint, with model `qwen3.5-ocr`, `store=false`, and the
      existing semantic `key_information_extraction` result schema
- [x] 5.2 Admit one PDF only within the existing 8 MiB report-source limit, require fresh original-file
      disclosure consent, never send the user filename or create OSS/public-file state, and sanitize
      upstream page-limit or capability rejection before using the original PDF for local Vision fallback
- [x] 5.3 Validate the Responses `ocr_result.kv_result` through the same per-field normalization,
      code-owned ASQ-3 routing, empty-only prefill, review reset, stale-response, no-persistence, and
      no-second-OCR/parser boundaries as the image path
- [x] 5.4 Cover the PDF signature/media/size gates, exact Responses envelope, public/workspace endpoint,
      timeout/cancellation, upstream failure and local fallback with injected transport, then run one
      attended non-PII synthetic PDF canary without using a selected or retained family report
- [x] 5.5 Update README, product architecture, provider matrix, retention policy, traceability, ADR,
      runbook, and this OpenSpec change; record that Alibaba Cloud does not document the exact
      `file_data` plus PDF KIE composition and that the 2026-09-11 canary is Alpha interoperability
      evidence rather than a production guarantee
- [x] 5.6 Verify the complete application bridge with the non-PII synthetic PDF: classify
      `asq3_report`, expose all twelve expected candidates, keep every PDF evidence page `null`, and
      cover conservative recovery from Qwen's combined score/result scalars and echoed result-field
      descriptions without accepting ambiguous multiple numbers, result phrases, or month values
- [x] 5.7 Accept bounded Responses `processed_text` only as auxiliary task text that may be fenced KIE
      JSON rather than full OCR; use concrete Chinese KIE descriptions requiring exact type-ID/unknown,
      verbatim title, numeric-only score fields, result-only wording, and `null` when missing; recover
      score/result bidirectionally only from one raw scalar with exactly one bounded number and one
      unambiguous result phrase; recognize split-line/full-width-hyphen titles independently of provider
      type; and retain the one-anchor-plus-three-distinct-grounded-scores fallback while keeping
      examination/weak/invalid-evidence documents unknown and all results preview-only

## 6. Transcription-assisted matching and conservative fusion

- [x] 6.1 Add one fixed full-transcription instruction to the image branch's existing single KIE
      request, retain bounded response `text` as provider-attested evidence, and keep PDF evidence
      limited to bounded `processed_text`, title, and accepted KIE scalars without claiming full text
- [x] 6.2 After Qwen success or its local fallback, run at most one recognized-text semantic request only
      when the user gives fresh consent and the selected generation provider is available; do not start
      a second OCR/parser request, cross-OCR cloud fallback, repair call, or source-byte disclosure
- [x] 6.3 Generalize the baseline merge so validated direct/parser candidates survive semantic absence or
      failure, missing direct fields may accept grounded semantic candidates, equal values become
      agreement, conflicts remain unresolved, and latent direct candidates become routable only after
      grounded semantic ASQ-3 classification
- [x] 6.4 Normalize deterministic labels with NFKC plus bounded punctuation/decorative-suffix removal,
      add only high-precision ASQ-3 synonyms, and reconstruct unfamiliar label/score/result blocks on
      the same geometric row as semantic evidence without deterministically mapping broad or unknown labels
- [x] 6.5 Add positive and negative synthetic regression coverage plus ADR, runbook, architecture,
      traceability, proposal, design, and spec updates; retain preview-only/manual-review behavior and do
      not claim a new live canary
