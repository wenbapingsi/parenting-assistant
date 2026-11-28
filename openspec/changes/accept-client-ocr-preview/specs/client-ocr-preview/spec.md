## ADDED Requirements

### Requirement: Accept recognized text and layout for report preview

The service SHALL accept a bounded RawDocument v1 via the authenticated client preview operation and apply its registered ASQ-3 and health-exam mappings. The response SHALL identify the client source, provide suggested values and available evidence, and leave absent values unfilled.

#### Scenario: A member submits an ASQ-3 score table

- **WHEN** an authorized member submits an ASQ-3 table with domain labels and scores
- **THEN** the response routes to the ASQ-3 draft form and provides each recognized domain score with available source evidence

#### Scenario: A device can provide only plain text

- **WHEN** a health-exam document contains height and weight in the recognized text and has no layout elements
- **THEN** the preview returns the supported measurements with units, preserves missing fields, and leaves unknown page and confidence empty

#### Scenario: Automatic routing has insufficient evidence

- **WHEN** the member requests automatic classification and the document cannot be classified
- **THEN** the preview returns the unknown route and creates no report

### Requirement: Keep client OCR transient and under member authority

The operation SHALL require an active member with document preview permission and valid session CSRF protection. It SHALL process only the supplied recognition result within the request, using the server's own provenance and business mappings.

#### Scenario: Preview without a server recognition provider

- **WHEN** a valid client result is previewed with no server OCR provider configured
- **THEN** the member can inspect the result without uploading original bytes, contacting a cloud service or creating a report

#### Scenario: Invalid layout or untrusted extra fields

- **WHEN** the request contains malformed or excessive layout, invalid page references or additional provider credentials or model controls
- **THEN** the server rejects the request without processing or saving a report

### Requirement: Use Vision only on explicitly configured development Macs

The Web runtime SHALL default to accepting client OCR. File-based recognition SHALL report the available parser and permit local Vision only when explicitly selected in macOS development.

#### Scenario: File parsing with client OCR as the default

- **WHEN** the member selects an independently configured Docling or approved Qwen file parser
- **THEN** the selected parser can run with its established disclosure requirements, and its failure cannot trigger an unconfigured Vision or a second cloud parser

#### Scenario: The operator enables Vision on a development Mac

- **WHEN** the operator explicitly selects local OCR on a supported macOS development host
- **THEN** existing local file recognition and supported local fallback are available
