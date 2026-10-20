## ADDED Requirements

### Requirement: Toy and book editors SHALL offer guided photo intake without automatic persistence

The toy and book editors SHALL each provide a guided photo card with capture/file selection, one-to-three
image previews, per-image removal, disclosure information, recognition, cancellation, identity-clue review,
an explicit primary online-enrichment action, and a secondary clue-only field action. The card SHALL explain
that photos identify lookup anchors rather than complete the record, which shots improve identification, and
that the existing manual and catalog paths remain available when either recognition or enrichment is
unavailable or insufficient.

#### Scenario: Member identifies a Chinese book from several views

- **WHEN** the member supplies a cover, back cover, and copyright page and recognition succeeds
- **THEN** the UI displays one or more book identity clues with photo evidence and confidence
- **AND** the member may explicitly use one clue for online enrichment, select sourced catalog data, and continue manual editing

#### Scenario: Member identifies a book from a title-only cover

- **WHEN** a single cover, cropped cover, or digital cover screenshot yields a strictly validated visible book title but no exact-edition fields
- **THEN** the UI displays the title-backed clue as usable and explains that the cover title is sufficient for online lookup
- **AND** it leaves ISBN, publisher, and edition completion to the separately confirmed catalog candidate rather than showing the generic insufficient-photo message

#### Scenario: Legacy insufficient state contradicts a usable clue

- **WHEN** a compatible older response reports `insufficient=true` together with a candidate whose title or valid ISBN and evidence pass browser validation
- **THEN** the UI derives usability from the validated lookup anchor, keeps clue adoption and online enrichment enabled, and does not ask for an unnecessary back cover or copyright page

#### Scenario: A book photo has no lookup anchor

- **WHEN** browser validation leaves no book candidate with a supported title or checksum-valid ISBN
- **THEN** the UI explains that no searchable title or valid ISBN was read
- **AND** it suggests retrying with a clear cropped cover or entering the title manually for catalog lookup

#### Scenario: Recognition fails or is cancelled

- **WHEN** the provider times out, returns invalid output, or the member cancels the request
- **THEN** the current toy/book form remains unchanged
- **AND** no family resource is saved and the member may retry or continue manually

#### Scenario: Online enrichment fails after successful photo recognition

- **WHEN** a photo clue exists but the explicitly selected catalog lookup fails or has no match
- **THEN** the UI preserves the photo clue, images, and current form without relabeling them as online data
- **AND** the member may retry, explicitly choose another provider, fill only the supported clue, or continue manually
