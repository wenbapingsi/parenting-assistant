## ADDED Requirements

### Requirement: WebUI SHALL show deterministic native-journal source status per answer

For every non-null growth-journal context, the WebUI SHALL render a Chinese badge and expandable panel
from persisted API provenance rather than model-authored source claims. Retrieved sources SHALL show a
natural date, answer-time version, interest count, and whether routine information was present. Visible
text SHALL NOT display journal UUIDs, internal field names, enum values, or engineering-style version labels.

#### Scenario: Three journals reached generation

- **WHEN** a restored turn contains three retrieved sources with provider-context disclosure
- **THEN** the answer shows `成长日志 · 3 条`
- **AND** the panel explains that the records entered this generation attempt without claiming every item was adopted

#### Scenario: Journal read was unavailable

- **WHEN** the saved status is unavailable
- **THEN** the UI states that growth journals are temporarily unreadable
- **AND** it does not show an authoritative empty-history message

### Requirement: Current-record navigation SHALL preserve historical truth

The source panel MAY open the exact current journal by its hidden ID. It SHALL NOT search for a substitute
by date, interest, or text. If the exact row is updated, archived, deleted, or inaccessible, the UI SHALL
explain that state while retaining the answer-time source summary.

#### Scenario: Source version has changed

- **WHEN** the user opens a source whose current version differs from the answer-time version
- **THEN** the UI opens the current record and explains both version numbers in natural Chinese
- **AND** the historical panel remains unchanged

#### Scenario: Source no longer exists

- **WHEN** the exact journal cannot be opened
- **THEN** the UI says the current record is no longer viewable
- **AND** it does not navigate to another record

### Requirement: Journal source rendering SHALL remain private and injection-safe

Dynamic source values SHALL render as text and SHALL be cleared or ignored on retry, logout, expiry,
account switch, and late responses. The panel SHALL describe the values as dated family observations,
not diagnosis, age-standard proof, or automatically established trends.

#### Scenario: Identity changes during an in-flight request

- **WHEN** the account or session epoch changes before a journal-backed response arrives
- **THEN** the late response does not repopulate answer or source UI
- **AND** no source from the previous identity remains visible
