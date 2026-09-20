## ADDED Requirements

### Requirement: The local Alpha MUST use a versioned Business Schema for health-exam understanding

The supervised local Alpha MUST register `child-health-exam/v1` independently from parser/OCR output.
The schema MUST own a stable document type, aliases, field paths, data kinds, canonical units, bounds,
required flags, and an allowlisted future form destination. Deterministic classification and field
matching MUST consume these schema definitions rather than provider-specific names. Incompatible
field meaning MUST require a new schema version.

The v1 schema MUST support exam date, age in months, height/length in centimeters, weight in kilograms,
head circumference in centimeters, tooth count, printed assessment, and follow-up date. It MUST NOT
contain a provider endpoint/model, prompt, RawDocument node, HTTP field, database command, clinical
interpretation, or user-editable storage path.

#### Scenario: A reviewed alias is added to the schema

- **WHEN** a report uses a reviewed synonym such as `裸重` for weight
- **THEN** the deterministic mapper can recognize that label through the schema definition without a
  Docling/OCR adapter change

#### Scenario: A parser returns its own field name

- **WHEN** OCR or Docling emits an untrusted provider-specific label or object property
- **THEN** the application uses only recognized evidence and the code-owned schema; the provider name
  cannot add a business field or destination

### Requirement: A health-exam preview MUST support local OCR and RawDocument without persisting data

An active member MAY explicitly preview one admitted PDF/JPEG/PNG up to 8 MiB through local OCR or the
exact-loopback Docling `RawDocument v1` path. The application MUST authenticate the session, require
CSRF for the preview mutation, validate MIME/filename/signature/size, propagate cancellation, and
return explicit selected/applied parser provenance.

Docling failure for a non-abort reason MUST fall back at most once to the existing local OCR provider
and MUST NOT send the original to Qwen, another cloud OCR/parser, or the selected generation model. An
aborted request MUST terminate without fallback. Preview MUST perform zero source, health-record, ASQ,
profile, conversation, or other repository writes.

#### Scenario: Docling produces a valid health-exam RawDocument

- **WHEN** ordered title/table evidence supports registered health fields
- **THEN** the dedicated health mapper returns `child_health_exam` and bounded temporary candidates,
  while the existing ASQ mapper remains `unknown`

#### Scenario: Docling is unavailable

- **WHEN** the user selected `docling_local` but the sidecar is absent or its output is invalid
- **THEN** local OCR runs once and the response declares `docling_local -> local_pipeline` with a fixed
  content-free reason

#### Scenario: The user leaves after preview

- **WHEN** the user reloads, logs out, switches session, replaces the file, or resets the form
- **THEN** the selected source preview and temporary structured candidates are discarded and no health
  record exists

### Requirement: Semantic synonym matching MUST be consented and evidence-grounded

If the selected approved generation provider is available, the browser MUST request consent for that
specific action before bounded recognized health evidence may leave the device. Declining MUST keep
deterministic local results and make no generation call. The generation provider MUST receive neither
the original bytes, filename, provider-native RawDocument JSON, stable family coordinates, nor a
database command/destination.

The model MAY return only `child_health_exam | unknown` and the registered v1 fields. Every non-null
candidate MUST cite current request evidence and code MUST verify literal support after allowed date,
month, and unit normalization. Ungrounded, out-of-range, conflicting, extra, malformed, or unknown-
document output MUST NOT be applied. Model failure MUST preserve valid deterministic candidates.

#### Scenario: A report uses an unregistered but synonymous label

- **WHEN** the model maps the label to a registered field and cites a line that directly contains the
  same normalized value
- **THEN** the application may return a temporary semantic suggestion for manual source comparison

#### Scenario: The model invents a weight

- **WHEN** the model proposes a value that is not literally supported by its cited current evidence
- **THEN** code rejects the candidate and leaves the field missing or keeps a valid deterministic value

#### Scenario: Deterministic and semantic candidates disagree

- **WHEN** both paths return different grounded values for one field
- **THEN** the field becomes uncertain and the browser does not prefill it automatically

### Requirement: The Web UI MUST keep health-exam review separate from durable child records

The child-profile workspace MUST expose a distinct health-exam tab showing the schema version,
original source preview, parser/model provenance, routing, temporary typed fields, and missing or
uncertain status. It MUST fill only empty controls, preserve manual input, and reject a response from
a stale session, replaced file, reset, or superseded request.

The page and processing-status API MUST state that persistence is unavailable. This slice MUST expose
no health save, confirm, activate, deactivate, history, trend, or answer-context action. The public
response MUST omit recognized text, RawDocument, evidence IDs, prompts/responses, raw failures, and
user filenames. The browser MUST NOT write the source or candidates to localStorage, sessionStorage,
IndexedDB, or Cache API.

#### Scenario: A field already contains a manual value

- **WHEN** a valid preview suggests a different value for a non-empty field
- **THEN** the browser keeps the manual value and reports that existing input was not overwritten

#### Scenario: The document cannot be classified as a health exam

- **WHEN** local and consented semantic evidence cannot establish `child_health_exam`
- **THEN** the route remains `unknown`, all candidates remain unavailable for prefill, and no storage
  target is executed

#### Scenario: A user tries to save the preview

- **WHEN** the health-exam tab is open in this slice
- **THEN** no save or confirmation control/API exists and the UI explains that structured persistence
  is the next separately reviewed change

### Requirement: Health-exam preview MUST remain supervised-local and non-clinical

This capability MUST be composed only into the exact loopback, `productionReady=false` local Alpha.
It MUST NOT alter default/production OCR approval, expose the service on LAN, claim representative
accuracy, calculate growth conclusions, diagnose a condition, or use temporary values in assistant
answers.

#### Scenario: A production composition starts

- **WHEN** a default or production application is built
- **THEN** it does not expose the health-exam preview routes or local Docling health workflow

#### Scenario: A real report is tested locally

- **WHEN** both adults and the operator satisfy the runbook prerequisites and explicitly preview a
  family report
- **THEN** the result is treated only as attended product-learning evidence and every value requires
  source comparison before any future durable workflow could use it
