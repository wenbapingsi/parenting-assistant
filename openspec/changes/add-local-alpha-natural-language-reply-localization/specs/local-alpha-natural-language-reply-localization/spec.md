## Purpose

Ensure every family-facing assistant answer uses understandable Chinese wording instead of exposing
internal context field names or controlled enum values, without changing saved business names or facts.

## ADDED Requirements

### Requirement: Generation prompts SHALL require family-facing Chinese wording

Every generation request that can produce a family-facing answer SHALL instruct the selected provider
not to echo internal JSON keys, context object names, or raw controlled enum values. The prompt SHALL
provide or reference the approved Chinese concepts needed to describe the admitted context while
preserving existing evidence and safety boundaries.

#### Scenario: Model explains a reading observation

- **WHEN** the provider receives a book event containing internal reading-mode and observation-stage
  fields
- **THEN** its instructions require wording such as “阅读方式”“听读”“正在探索”
- **AND** the answer is instructed not to emit `readingMode`, `observationStage`, `listening`, or
  `exploring`

### Requirement: Local code SHALL remove registered internal vocabulary before disclosure

After the provider output passes the strict `AgentDecision` schema and before answer text is persisted
or returned, local code SHALL deterministically replace every registered model-visible internal field
name and controlled enum token used as implementation vocabulary in conclusion, explanation, action,
observation, and escalation text with its approved Chinese family-facing label. An identical ordinary
English word outside a technical context is not implementation vocabulary. This operation SHALL NOT
call any provider and SHALL be idempotent.

#### Scenario: Provider echoes context implementation names

- **WHEN** a valid structured provider answer contains `confirmedChildFacts`, `childResourceContext`,
  `observationStage`, `listening`, and `exploring`
- **THEN** the disclosed and persisted answer contains their approved Chinese descriptions
- **AND** none of those raw tokens remains in any answer text slot

#### Scenario: Localizer runs more than once

- **WHEN** the same already-localized answer is processed again
- **THEN** every answer text slot remains byte-for-byte unchanged
- **AND** no generation, knowledge, catalog, or mutation provider is called

### Requirement: Localization vocabulary SHALL cover the complete model-visible schema

The localization registry SHALL contain a family-facing label for every internal key and controlled
enum value admitted to any model-visible child profile, ASQ-3, health exam, knowledge, or child-resource
projection. Automated verification SHALL enumerate that admitted vocabulary and fail when a new entry
lacks a label. Runtime localization SHALL preserve intent, risk, reply source, provenance, dates,
counts, and evidence structure.

#### Scenario: A new model-visible enum is added without a label

- **WHEN** the model context contract adds a controlled enum value but the localization registry is not
  updated
- **THEN** the vocabulary coverage test fails
- **AND** the incomplete change cannot satisfy the localization release gate

### Requirement: User and catalog business names SHALL remain exact

Localization SHALL protect child nicknames, toy names, book titles, author names, custom challenge and
goal titles, notes, and other displayed business values originating from family or reviewed catalog
data. It SHALL replace only complete registered internal tokens and SHALL NOT translate arbitrary
English, brands, ISBNs, dates, or numbers.

#### Scenario: English book title resembles ordinary English text

- **WHEN** the selected book title is “The Very Hungry Caterpillar” and the answer also contains a raw
  internal enum token
- **THEN** the enum token is localized
- **AND** the book title remains exactly “The Very Hungry Caterpillar”

#### Scenario: Custom value equals a registered token

- **WHEN** a family-entered title or name exactly equals a registered internal token
- **THEN** the occurrence representing that protected business value remains unchanged
- **AND** occurrences used as implementation vocabulary elsewhere in the answer are localized

#### Scenario: Ordinary English and a URL contain common registered words

- **WHEN** an answer contains ordinary prose such as `shared reading` and a URL whose path contains
  `/book/status`
- **THEN** those strings remain byte-for-byte unchanged
- **AND** the same ordinary words are localized only when they appear in a registered field, enum, or
  technical-expression context

### Requirement: Localization SHALL NOT change evidence meaning

Natural-language localization SHALL only change presentation vocabulary. It SHALL NOT infer reading,
understanding, completion, mastery, developmental status, or medical conclusions that are absent from
the admitted evidence. Existing no-match, unavailable, safety, fallback, provenance, and replay
semantics SHALL remain unchanged, and existing historical answers SHALL NOT be rewritten.

#### Scenario: One exploratory listening event is available

- **WHEN** the context contains one event whose registered values map to “听读” and “正在探索”
- **THEN** the answer may describe that dated observation in Chinese
- **AND** localization does not convert it into a claim that the child understood or mastered the book
