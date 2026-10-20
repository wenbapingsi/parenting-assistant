## ADDED Requirements

### Requirement: Colloquial resource-progress evaluations SHALL use brief rather than direct or guided

Explicit questions equivalent to “小蛮最近玩具玩的怎样、怎么样、好不好” or the corresponding recent
book-reading/comprehension evaluation MUST use the `brief` answer policy, with an 80–160 visible-Chinese-
character target and a 320-character hard maximum. The presence of “怎样” or “如何” MUST NOT select
`guided` when it is part of a bounded progress-evaluation phrase. Requests that ask how to act, teach,
guide, cultivate, arrange, or improve MUST continue to use `guided`. Existing detailed and safety
precedence MUST remain unchanged.

#### Scenario: 怎样 asks for a recent recap

- **WHEN** a member asks “小蛮最近玩具玩的怎样” without requesting detailed analysis
- **THEN** the turn uses `brief` with the 80–160 target and 320 hard maximum
- **AND** it does not use the 160-character `direct` hard maximum or the ordinary-advice `guided` policy

#### Scenario: 好不好 asks for a recent recap

- **WHEN** a member asks “小蛮最近玩具玩得好不好”
- **THEN** the turn uses `brief`
- **AND** the evaluation wording alone does not create action advice

#### Scenario: 怎样培养 remains guidance

- **WHEN** a member asks “怎样培养宝宝收拾玩具的习惯”
- **THEN** the turn uses `guided`
- **AND** no family resource history is read unless an independent explicit resource-history intent is satisfied

### Requirement: Presentation hard-limit failure SHALL remain distinguishable from provider structure failure internally

The system MUST classify provider envelope, JSON parsing, and structured-schema validation failures as
`invalid_output`. When a complete provider decision has passed structural validation but remains above
the selected non-health presentation hard maximum after all allowed whole-section removal, the system
MUST classify the failure as `presentation_limit_exceeded`. It MUST NOT reclassify that case as provider
JSON/schema invalidity.

Both internal reasons MUST map to the existing public `provider_response_invalid` value. Neither the
internal diagnostic nor the public response, logs, or persisted diagnostic columns MAY contain the raw
provider body, invalid JSON, family text, or removed answer sections.

#### Scenario: Malformed JSON is invalid output

- **WHEN** the provider returns a response that cannot pass the configured JSON/schema contract
- **THEN** the internal failure is `invalid_output`
- **AND** the public API reports `provider_response_invalid` without the raw response

#### Scenario: Valid brief response exceeds 320 characters after allowed compaction

- **WHEN** a structurally valid brief answer remains above 320 visible characters after removing only the
  complete sections permitted by the brief policy
- **THEN** the internal failure is `presentation_limit_exceeded`
- **AND** the public API still reports `provider_response_invalid` without persisting or returning the rejected prose

#### Scenario: Diagnostic logs remain body-free

- **WHEN** either internal failure is observed by tests or runtime diagnostics
- **THEN** only fixed error codes and existing bounded provider/turn metadata may be recorded
- **AND** raw provider output and family content are absent from logs and public error payloads
