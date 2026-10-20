## ADDED Requirements

### Requirement: Resource photos SHALL produce transient typed candidates only after explicit disclosure consent

The local Alpha SHALL accept one through three JPEG or PNG toy/book photos for a single preview only after
the current member explicitly consents to sending those photos to the displayed provider. It SHALL validate
the exact object shape, canonical base64, MIME signature, per-image and aggregate limits before any provider
call. It SHALL remove JPEG/PNG location, comment, text, and application metadata before disclosure and reject
an image that cannot be safely sanitized. Preview SHALL NOT create or update a toy, book, event, goal, challenge, profile, conversation, or
knowledge document.

#### Scenario: Member previews three book photos

- **WHEN** an active member selects a cover, back cover, and copyright-page image and confirms disclosure
- **THEN** the service sends only the decoded images and code-owned extraction instructions to the bound visual provider
- **AND** the Qwen request enables its explicit high-resolution image mode and keeps the selected image order stable while placing image parts before the instruction text
- **AND** the provider receives sanitized image bytes without the source filename or embedded EXIF/GPS/text metadata
- **AND** it returns transient typed candidates without persisting the images or candidate

#### Scenario: Consent or image validation fails

- **WHEN** consent is absent or any image has an unsupported MIME, mismatched signature, invalid base64, or exceeded limit
- **THEN** the service rejects the request before invoking any external provider
- **AND** no partial record or catalog request is created

#### Scenario: Member selects local photos while cloud capability is not ready

- **WHEN** an authenticated member has an editable toy or book form and the photo capability is still loading or unavailable
- **THEN** the browser still allows JPEG/PNG selection and creates only an ephemeral local preview
- **AND** disclosure consent and provider analysis remain disabled until the capability reports available
- **AND** selection alone sends no bytes to the service or external provider

#### Scenario: Login completes while the resource workspace is already visible

- **WHEN** the member opens the toy/book workspace before login and then establishes a session
- **THEN** the browser initializes the visible resource collection, catalog status, and photo-capability status without another tab switch or manual reload
- **AND** saving or approving provider configuration in the same session refreshes the dependent photo and catalog capability status

### Requirement: Photo understanding SHALL extract lookup anchors rather than complete records

Toy and book candidates SHALL use separate strict schemas and SHALL be limited to identity fields useful for
catalog lookup. Every proposed anchor SHALL identify the source photo, confidence, and whether it came from
visible text or visual inference. Values not supported by the photos SHALL remain absent. The photo provider
SHALL NOT attempt to complete age, materials, play guidance, ability dimensions, safety claims, publication
details, page count, subjects, or descriptions that belong to sourced catalog enrichment. A type mismatch,
multiple objects, or insufficient identity evidence SHALL be reported explicitly instead of merging fields
or fabricating a precise product/version.

#### Scenario: Generic unlabeled blocks are photographed

- **WHEN** the images support a generic block-toy category but show no reliable brand or model
- **THEN** the candidate may propose the generic type as visual inference
- **AND** brand, model, manufacturer, advertised age, and safety claims remain absent

#### Scenario: A book edition is not visible

- **WHEN** a single cover, cropped cover, or digital cover screenshot contains a clearly visible title but no copyright or ISBN evidence identifies a specific edition
- **THEN** the result SHALL contain at least one book candidate whose title has `visible_text` evidence from that image
- **AND** the candidate SHALL contain a title-based catalog lookup query even when author, publisher, ISBN, or edition is absent
- **AND** the absence of exact-edition evidence SHALL NOT make the result insufficient
- **AND** it SHALL NOT invent the publisher, ISBN, edition, page count, or publication date

#### Scenario: No usable book lookup anchor is visible

- **WHEN** strict validation leaves neither a usable title nor a checksum-valid ISBN
- **THEN** the result contains no book candidate and reports insufficient identity evidence
- **AND** an author, publisher, series, or volume alone SHALL NOT be treated as a sufficient book lookup seed

#### Scenario: A labeled toy provides enough identity for lookup

- **WHEN** a package photo visibly supports a toy name or valid barcode, with optional brand or model evidence
- **THEN** the result contains only the supported lookup anchors and their photo evidence
- **AND** brand or model alone SHALL NOT produce a catalog lookup seed
- **AND** richer play, age, materials, ability, and safety fields are left to catalog enrichment

### Requirement: Catalog enrichment SHALL be the explicit primary completion path

The service SHALL derive only a validated, bounded toy or book lookup seed from accepted recognition fields.
The browser SHALL label the photo result as an identity clue and present an explicit "use this clue to enrich
online" action as the primary next step. The action SHALL name the catalog provider that a click will use. It
SHALL NOT invoke catalog lookup merely because photo preview
succeeded. The catalog provider SHALL receive only the validated text/identifier seed, never the photos, and
its candidates SHALL remain separately labeled as online data with their own provider/source provenance. The
system SHALL NOT silently switch providers or treat photo evidence/visual inference as a catalog source. A
toy lookup SHALL require at least a name or a validated barcode; brand and model alone SHALL NOT start a
lookup. A book lookup SHALL require at least a visible title or a checksum-valid ISBN; author and publisher
may only narrow that query. Every populated catalog field that can be adopted SHALL reference a source carried
by that candidate.

For a photo candidate with an evidence-backed Chinese title but no evidence-backed checksum-valid ISBN, the
browser MAY deterministically recommend Qwen book enrichment only when that provider is ready and the member
has not manually selected a book catalog provider in the current intake draft. The recommendation SHALL NOT
silently change the provider selector or invoke catalog lookup. A member click SHALL align the selector to the
named provider and issue exactly one request. Any manual provider selection SHALL take precedence and SHALL NOT
be overwritten by a later recommendation.

#### Scenario: A valid ISBN is recognized

- **WHEN** a candidate contains a checksum-valid ISBN
- **THEN** the UI may populate the existing book lookup form with that ISBN
- **AND** the member explicitly chooses whether and which catalog provider to query

#### Scenario: Online enrichment succeeds

- **WHEN** the member confirms a photo clue, explicitly starts online enrichment, and selects a catalog candidate
- **THEN** the catalog candidate may propose the complete supported toy or book fields with catalog provenance
- **AND** the photo evidence remains distinguishable from catalog data and neither stage saves the record

#### Scenario: A Chinese title-only photo can recommend Qwen

- **WHEN** a validated photo candidate has an evidence-backed Chinese title, no evidence-backed valid ISBN, Qwen book enrichment is ready, and the member has not manually selected a provider
- **THEN** the browser may recommend Qwen without changing the provider selector or sending a request
- **AND** the photo action names Qwen and only a member click aligns the selector and sends one Qwen request

#### Scenario: Manual provider choice takes precedence

- **WHEN** the member manually selects a book catalog provider before or after reviewing the photo candidate
- **THEN** the photo action names and uses that provider
- **AND** a Chinese title recommendation does not replace the manual choice or send a request before the click

#### Scenario: Online enrichment fails

- **WHEN** the selected catalog provider times out, is offline, returns no result, or returns invalid output
- **THEN** the photo clue and current manual form remain available for retry or clue-only/manual entry
- **AND** the system does not silently query another provider or promote photo inference to catalog provenance

#### Scenario: Open Library returns no Chinese-title candidate

- **WHEN** the member explicitly queries Open Library with the Chinese title and it returns zero candidates
- **THEN** the browser explains that Chinese translated-title or edition coverage may be limited
- **AND** it may offer a provider-named Qwen retry when Qwen is ready, or suggest explicit Google Books selection or adding an ISBN
- **AND** it preserves the current provider and sends no second request until the member clicks again

#### Scenario: A recognized standard-length numeric barcode has an invalid check digit

- **WHEN** visible text resembles a barcode but fails the code-owned identifier validation
- **THEN** the provider result is rejected or the identifier remains absent
- **AND** it is not returned or used as an exact catalog lookup identifier

#### Scenario: Only a valid barcode is visible

- **WHEN** a toy photo provides a validated barcode but no reliable product name
- **THEN** the barcode alone may seed the explicitly requested catalog lookup
- **AND** brand and model alone would not be sufficient

#### Scenario: A legacy upstream boolean contradicts validated candidates

- **WHEN** an older or inconsistent provider response reports `insufficient=true` but contains one or more candidates that pass the strict field and evidence contract
- **THEN** the adapter SHALL derive the public insufficient state from the validated candidate count and report the result as usable
- **AND** the browser SHALL keep candidate review, clue-only adoption, and explicit catalog enrichment available rather than trusting the contradictory boolean

#### Scenario: No validated candidate remains

- **WHEN** strict validation leaves the result with zero candidates
- **THEN** the public result is insufficient regardless of a conflicting upstream `insufficient=false`
- **AND** the book UI explains that no searchable title or valid ISBN was recognized rather than claiming that a specific edition was required

### Requirement: Clue and catalog adoption SHALL preserve user control and existing values

The browser SHALL distinguish transient photo clues from catalog candidates and show their evidence/source,
confidence where applicable, and differences before adoption. A clue-only action SHALL only fill supported
identity anchors into empty fields. Applying a catalog candidate SHALL follow the existing catalog difference
and provenance rules. Neither action SHALL overwrite an existing form value by default or save a record.
Final persistence SHALL continue through the existing toy/book confirmation and save action.

Every non-empty catalog field offered for adoption SHALL carry field provenance that resolves to a source in
the same candidate. A candidate with an unprovenanced populated field SHALL be rejected rather than allowing
that network value to be persisted as if it were user-authored.

#### Scenario: Existing book has a user-edited publisher

- **WHEN** a photo candidate proposes a different publisher
- **THEN** the page displays the difference but leaves the current publisher unchanged
- **AND** no update occurs until the member explicitly edits and saves the book form

### Requirement: Resource-photo browser state SHALL be ephemeral and identity fenced

Selected files, previews, candidates, consent, and late responses SHALL stay in page memory only. They SHALL
be cleared and object URLs revoked on explicit reset, logout, session expiry, identity switch, or relevant
resource workspace reset. A response started under an older identity generation SHALL not render for the
current identity.

#### Scenario: Account changes during recognition

- **WHEN** a photo request is in flight and the operator switches household member
- **THEN** the old files, previews, consent, and candidates are cleared
- **AND** the late result is ignored rather than rendered under the new session
