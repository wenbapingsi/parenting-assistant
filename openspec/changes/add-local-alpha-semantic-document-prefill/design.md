## Context

The ASQ-3 OCR pipeline already produces bounded lines, locations, and optional recognition confidence,
then runs a conservative code mapper. That mapper is reliable when a source uses expected labels but
cannot understand arbitrary publisher wording. The configured generation models can perform that
semantic match, although their output is untrusted and their execution may disclose recognized family
text to a cloud provider.

The design keeps four authorities separate:

1. OCR observes source text and locations.
2. The semantic model proposes a document kind and field meanings.
3. Code validates evidence, derives the form destination, and merges candidates.
4. A spouse reviews and explicitly submits the ordinary ASQ-3 draft contract.

## Goals / Non-goals

**Goals:**

- Recognize ASQ-3 documents and fields despite noncanonical headings.
- Preserve an evidence location for each accepted semantic candidate.
- Automatically route a validated `asq3_report` preview to the ASQ-3 draft form without writing data.
- Preserve deterministic suggestions and manual entry whenever semantic analysis cannot help.
- Make the second, potentially cloud, disclosure boundary visible and explicit.
- Leave a small code-owned registration point for future reviewed document types.

**Non-goals:**

- Child health-exam support, generic document storage, background extraction, or batch processing
- Source-file disclosure to a generation model or multimodal parsing
- Model-owned storage routing, lifecycle mutation, scoring, diagnosis, or clinical interpretation
- Production-grade document ingestion or production enablement

## Component Boundaries

- `packages/providers` owns a bounded semantic-analysis transport contract implemented by the existing
  selected generation-provider adapters. It does not receive repositories, storage commands, source
  bytes, conversation history, or tools.
- `apps/pilot-api` owns source admission, OCR orchestration, temporary evidence IDs, the strict semantic
  input/output schema, evidence validation, the closed document registry, candidate merging, public
  projections, cancellation, and content-free failures.
- The deterministic ASQ-3 mapper remains independent of semantic availability and runs before semantic
  augmentation.
- The Web UI owns the explicit combined action, provider/disclosure explanation, transient suggestions,
  manual corrections, stale-response rejection, and the existing source-review acknowledgement.
- The ASQ-3 repository remains unaware of OCR and semantic result objects. It accepts only the existing
  complete reviewed draft contract.

## Message Flow

1. An authenticated active spouse selects an admitted PDF, JPEG, or PNG and explicitly chooses smart
   recognition. Selection, preview, and save do not invoke OCR or a model.
2. The exact configured OCR provider runs under the existing media, consent, and no-fallback rules.
3. The service normalizes successful OCR evidence into a bounded ordered set of temporary line IDs,
   text, page-qualified locations, and optional OCR confidence. It always runs the deterministic ASQ-3
   mapper and retains that result for fallback.
4. If semantic analysis was requested, one selected model is configured and family-data-approved, and
   the user has acknowledged any cloud recognized-text disclosure, the service snapshots that adapter.
5. The model receives a fixed code-owned instruction, the exact active type vocabulary, the ASQ-3 field
   vocabulary, and bounded OCR lines with temporary IDs. OCR text is quoted as untrusted document data,
   not executable instructions. No file, file name, household/report coordinate, prior turn, tool, web
   access, or persistence capability is included.
6. The provider returns one strict versioned JSON value. The application rejects extra properties and
   validates every classification and field reference against the submitted evidence set.
7. Code derives the destination from the registry, merges valid semantic candidates with deterministic
   candidates, and returns a transient no-store preview. Raw OCR lines and raw model output are not
   returned.
8. A source, report, identity, session, or request-generation mismatch causes the browser to discard the
   response. Otherwise it may open the ASQ-3 form and prefill only empty fields.
9. Persistence remains a later explicit request containing only the ordinary complete ASQ-3 report,
   source, exact draft version where applicable, and fresh source-review acknowledgement.

## Closed Type and Destination Registry

The current public document-kind union is exactly:

```text
asq3_report | unknown
```

The model schema contains document kind but no storage destination. After evidence validation, an
application-owned registry derives:

```text
asq3_report -> asq3_report_draft
unknown     -> no destination
```

`asq3_report_draft` is a logical UI/command destination, not a database table name. Classification can
select a form, but it cannot invoke the form's save command. Unrecognized kinds, unsupported documents,
insufficient evidence, and invalid semantic output resolve to `unknown` for the public preview.

The registry interface may later add a separately specified handler, schema, form, authorization rule,
and persistence command for another type. Merely reserving that extension point does not expose or
accept `child_health_exam` now.

## Semantic Result and Evidence Contract

The versioned semantic response is a strict discriminated object containing:

- one document kind from the current closed vocabulary;
- bounded OCR line IDs supporting an `asq3_report` classification;
- zero or more mappings to the existing questionnaire interval, assessment date, five domain scores,
  and five source-printed zone fields; and
- bounded OCR line IDs supporting every field mapping.

The model does not return a storage destination, database identity, arbitrary field name, prose answer,
numeric correctness confidence, or lifecycle instruction. It may map semantically equivalent source
labels to canonical fields, but a mapped value is admitted only when its cited line exists and the
value is present under documented, lossless code-owned normalization. Dates, intervals, scores, and
zones must also pass the existing strict ASQ-3 field validation. A zone must be explicitly represented
by source text; it cannot be calculated from a score. Baby age, file name, upload time, or general model
knowledge cannot supply a missing field.

Temporary line IDs are resolved back to existing bounded page locations before the public response.
The response does not reveal questionnaire item text or full OCR lines. Model-reported confidence is
not accepted. Existing numeric confidence remains OCR recognition metadata only; semantic provenance
is represented by evidence and the origin `semantic_model` or `combined`.

## Candidate Merge Rules

Merge order is code-owned and deterministic:

1. Existing manually entered form values are never overwritten.
2. The deterministic mapper's result remains present even when the semantic call fails.
3. A valid semantic value may fill a field that the deterministic mapper marked missing.
4. Equal valid deterministic and semantic values may become one `combined` suggested candidate.
5. Different plausible values for one field become `uncertain`; neither is silently selected.
6. Invalid, ungrounded, out-of-range, or inferred semantic values are omitted or remain missing.

Any OCR or semantic result resets the ordinary source-review acknowledgement. A source or field change
after prefill also resets it. Candidate origin and evidence help review but never authorize save or
wife-only confirmation.

## APIs and Public Projection

An additive authenticated document-analysis preview operation accepts one existing admitted source,
explicit semantic intent, and separate cloud-disclosure acknowledgements for OCR bytes and semantic
recognized text when each applies. It returns:

- redacted OCR provider/execution provenance;
- semantic state such as `not_requested`, `augmented`, or `unavailable`, plus redacted selected-provider
  identity when used;
- validated `asq3_report | unknown` classification and its bounded locations;
- the code-derived `asq3_report_draft` destination or no destination;
- merged ASQ-3 candidates with state, bounded location, OCR confidence where applicable, and origin; and
- mapper, semantic-schema, prompt, registry, and merge-policy versions.

The existing OCR status projection gains only additive semantic readiness and disclosure information,
without keys or provider errors. The existing ASQ-3 OCR preview may delegate to the shared pipeline or
remain a deterministic compatibility route. No conversation API, report persistence API, or lifecycle
API accepts the semantic result object.

All operations use existing active-member, same-origin, CSRF, no-store, size, timeout, and cancellation
controls.

This slice emits no asynchronous event, queue job, webhook, or durable analysis-completed notification;
the preview request is synchronous and transient.

## Provider Abstraction

Semantic analysis is a distinct operation from both OCR and parenting conversation generation. It
reuses the provider-admin selection and credentials for this Alpha, but snapshots exactly one adapter
at semantic request admission. A later provider selection change affects only a later request.

There is no second-provider fallback, cross-provider retry, repair prompt, conversational retry, or
arbitrary prose-to-JSON scan. A provider without the required strict contract is unavailable for this
operation. One documented whole-response wrapper normalization may be shared with the existing strict
provider adapters, after which the semantic schema and evidence references are validated locally.

Semantic provider approval does not enable cloud OCR, and OCR approval does not enable semantic
disclosure. When OCR is local and semantic execution is cloud, the UI must describe those two facts
separately before the request.

## Security and Privacy

Recognized family text is sensitive even when the original file remains local. A cloud semantic call
therefore requires the selected provider's family-data approval and an explicit disclosure
acknowledgement for that request. The model receives only bounded recognized lines needed for the
classification/mapping task. Source bytes, locally rendered pages, file names, stable family/report
coordinates, and existing family records are excluded.

OCR lines are untrusted data and cannot broaden the output schema, request tools, choose a destination,
or issue persistence commands. Raw OCR text, prompt bodies, provider response bodies, temporary line
IDs, and evidence snippets are transient and must not enter PostgreSQL, browser storage, logs, metrics,
or public error responses. Buffers are released after the synchronous request or cancellation.

## Failure Handling

- OCR admission or recognition failure retains the selected source and manual form path.
- Missing configuration, absent approval/consent, timeout, cancellation, provider rejection, malformed
  JSON, schema mismatch, or prompt-wrapper failure produces `semantic unavailable` and returns the
  deterministic mapper result without another model call.
- A well-shaped response with an invalid evidence reference or ungrounded field cannot populate that
  field. Insufficient classification evidence resolves to `unknown`.
- Conflicting rule/model evidence remains uncertain. No confidence threshold silently selects it.
- A response belonging to an earlier file, report version, identity, session, or browser request
  generation is discarded before rendering.
- Public failures are fixed and content-free; they do not echo OCR text, model text, provider request
  IDs, credentials, filenames, or report values.

## Observability

The service may record content-free counters and latency buckets for OCR outcome, semantic provider ID,
semantic outcome category, classified-kind category, and candidate-origin counts. It must not record
recognized content, evidence, field values, raw responses, source names, credentials, or stable family
coordinates. Provider transport request IDs remain internal to the adapter and are not logged by the
application or returned publicly.

## Deployment and Rollout

The feature is available only in the existing loopback local Alpha. With no selected semantic-capable
provider, OCR and manual entry continue normally. Because current generation providers are cloud
services, the Web UI defaults semantic disclosure to unacknowledged for each new explicit analysis.
Synthetic ASQ-3 fixtures must prove fuzzy heading mapping, strict grounding, provider failure fallback,
unknown classification, no-write behavior, and stale-response rejection before attended family use.

The feature does not change `productionReady=false` and does not authorize production provider use.

## Migration Strategy

No database migration is needed. Semantic evidence and results are transient, and the document registry
is code-owned. Existing drafts, confirmed reports, OCR routes, provider vault documents, conversations,
and purge behavior remain readable and unchanged. Adding a future document type requires a separate
reviewed change and any storage migration that type actually needs.

## Alternatives and Trade-offs

### Expand hard-coded aliases only

Rejected as the sole approach. Aliases are useful fixtures and fallback rules, but publisher wording
will continue to vary and maintaining an exhaustive list recreates a brittle parser.

### Let the model return a persistence destination and save immediately

Rejected. A probabilistic output must not select arbitrary storage or cross the existing family-review
and wife-confirmation boundaries.

### Send the original file to a multimodal model

Deferred. It increases disclosure, duplicates the OCR-provider boundary, and is unnecessary to test
whether semantic matching fixes the current field-name problem.

### Build the complete document-ingestion architecture now

Deferred. A full inbox, health-exam schema, async jobs, batch upload, and reprocessing are separate
product slices. The closed registry creates an extension seam without claiming those features exist.

### Configure a second semantic-model selection

Deferred for the local Alpha. Reusing the already selected approved model keeps setup small. A future
production design may separate conversational and extraction providers after evaluating quality,
retention, region, and cost independently.
