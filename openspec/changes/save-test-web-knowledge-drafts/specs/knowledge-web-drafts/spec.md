## ADDED Requirements

### Requirement: Save and reopen a reference document draft

An isolated Web deployment SHALL allow a system administrator to save a reference document as a draft in a selected PostgreSQL catalog. Authorized members SHALL be able to reopen its metadata and download its retained original.

#### Scenario: Save and reopen

- **WHEN** the administrator enables the draft mode on both sides, confirms the knowledge use and saves a valid document
- **THEN** reopening the library after restarting Web and the private service shows the saved metadata, draft status and an original with the uploaded bytes
- **AND** saving a draft does not publish it or call a provider

#### Scenario: Protect the stored version

- **WHEN** submissions compete, repeat a document key and version, or fail before committing the draft
- **THEN** each committed version has a complete readable original and a unique key and version; an existing version is preserved

#### Scenario: Preserve access boundaries

- **WHEN** a member lacks the existing catalog management permission, the request lacks valid session or CSRF credentials, or the selected bindings disagree
- **THEN** the Web request cannot create a draft in the selected catalog
- **AND** file mode and fixed-revision PostgreSQL reads retain their existing behavior
