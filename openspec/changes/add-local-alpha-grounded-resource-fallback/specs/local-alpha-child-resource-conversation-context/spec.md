## ADDED Requirements

### Requirement: Retrieved resource turns SHALL degrade to a grounded local answer for eligible provider failures

When a non-health child-resource request has a `retrieved` context that was projected into the selected
generation adapter, and that generation cannot be adopted because of invalid structured output,
timeout or an explicitly classified provider upstream-unavailable failure, intent mismatch, or presentation hard-limit failure, the system
MUST create a deterministic local answer from that same bounded projection. It MUST NOT retry another
provider, re-read a wider repository scope, or use the failed provider body. Authentication,
configuration, `rate_limited`, explicit upstream rejection, post-generation safety rejection, `no_match`,
`unavailable`, caller cancellation, provider-aborted operations, unknown exceptions, and paths that never called generation MUST retain their existing failure or local-state behavior rather than using this grounded fallback.

The deterministic answer MAY contain only the resource display name, latest selected `occurredOn`, and
a recognized allowlisted observation stage. The stage MUST be rendered as ordinary Chinese, and an
unknown stage MUST be omitted rather than copied. Play/reading mode, comprehension signals, free-form
notes, custom challenge/goal text, ability prose, catalog data, and unselected records MUST NOT enter
the fallback answer. The answer MUST describe the evidence as a dated family observation and MUST NOT
infer mastery, comprehension mastery, age-standard attainment, ASQ results, or medical conclusions.
The resource display name MUST be treated as maintained data. The renderer MUST remove ASCII C0/DEL,
C1, and Unicode bidirectional/format controls; remove the Chinese quotation/book-title delimiters
`“”《》`; collapse whitespace; and bound the result to at most 80 Unicode characters, using an ellipsis
when truncation is required. The complete local decision MUST pass the output-safety validator before
adoption. A failed local safety check MUST retain the generic provider fallback without disclosing the
unsafe display name.

#### Scenario: Invalid provider JSON still yields the latest toy observation

- **WHEN** a non-health toy-progress turn projects a retrieved toy and its selected play event into the
  generation adapter, but the final provider output does not satisfy the JSON/schema contract
- **THEN** the saved answer names the toy, the latest selected event date, and only a recognized
  allowlisted observation stage
- **AND** it excludes event notes and states that one observation does not prove mastery or all-toy performance

#### Scenario: Retrieved book has no selected reading event

- **WHEN** a book-reading request retrieves an active saved book, calls generation, and an eligible provider
  failure occurs while that bounded context contains no event
- **THEN** the fallback says that the book record was found but no reading observation is available
- **AND** it does not say that the book is absent, invent a reading stage, or infer understanding

#### Scenario: Unknown observation stage is not echoed

- **WHEN** an otherwise eligible event contains an unrecognized observation-stage value
- **THEN** the grounded renderer omits that value and uses only the resource name and event date
- **AND** the unrecognized string, modes, comprehension signals, and free-form notes are neither persisted
  into the new reply nor disclosed by it

#### Scenario: Post-safety rejection does not use the grounded renderer

- **WHEN** provider output for a retrieved resource turn is rejected by the local output-safety check
- **THEN** the system retains the existing safety-rejection fallback behavior
- **AND** it does not replace that failure with a resource-grounded answer

#### Scenario: Cancellation and unknown exceptions remain failures

- **WHEN** the caller aborts a retrieved resource turn, the adapter reports `PROVIDER_ABORTED`, or an
  unknown exception is folded into the generic upstream-unavailable public category
- **THEN** caller cancellation propagates and the other cases retain the generic provider-failure answer
- **AND** none of them is presented as a grounded family-record answer

#### Scenario: Maintained resource name cannot escape the fixed renderer

- **WHEN** a resource display name contains ASCII C0/DEL, C1, bidirectional/format controls, Chinese
  quotation/book-title delimiters, repeated whitespace, more than 80 Unicode characters, or text that
  would make the final local decision fail output-safety validation
- **THEN** the controls and `“”《》` are removed, whitespace is collapsed, the name is bounded to 80
  Unicode characters, and the complete candidate is validated after rendering
- **AND** an unsafe candidate is discarded in favor of the generic provider fallback

### Requirement: Grounded fallbacks SHALL preserve provider-attempt provenance while remaining visibly useful

An eligible grounded answer MUST be persisted with `replySource=provider_fallback`, its actual internal
provider failure code, and the original retrieved child-resource provenance. Its resource usage MUST
remain `usedForGeneration=true`, and the public context MUST remain `disclosure=provider_context`.
The Web client MUST show the saved grounded answer and identify it as a local fallback only when the
provider-fallback source, retrieved/provider-context provenance, an eligible public failure code, and
the deterministic renderer's fixed-prefix signature all agree; it MUST NOT
replace that answer with the generic retry presentation solely because a public provider failure code
is present. The family-record panel MUST disclose that the bounded records entered the generation
adapter and that the model answer was not adopted.

Previously stored generic fallback turns MUST keep their historical generic-error presentation. Exact
replay, refresh, and restart MUST return the persisted grounded or historical reply classification
without re-calling the provider or repository.

#### Scenario: Grounded timeout fallback remains provider context

- **WHEN** a retrieved resource turn times out after the context reaches the generation adapter and the
  grounded renderer produces an answer
- **THEN** the turn source remains `provider_fallback` and its public resource disclosure remains
  `provider_context`
- **AND** the WebUI displays the persisted local answer with the family-record provenance instead of a
  generic timeout-only message

#### Scenario: Legacy generic fallback remains an error

- **WHEN** the member reopens a turn saved before this change with a known generic provider-fallback reply
- **THEN** the WebUI continues to present the matching retry/error guidance
- **AND** it does not reinterpret that historical template as a grounded family-record answer

#### Scenario: Idempotent replay does not regenerate the local answer

- **WHEN** the exact request ID for a grounded resource fallback is replayed
- **THEN** the stored reply, source, internal failure reason, and child-resource provenance are returned unchanged
- **AND** neither generation nor child-resource repositories are called again
