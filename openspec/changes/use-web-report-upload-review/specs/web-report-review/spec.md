## ADDED Requirements

### Requirement: Browser report intake and review

The family Web console SHALL allow an authorized member to upload an ASQ-3 or health exam report, resume the receipt, check its fields and save a draft in the corresponding report library.

#### Scenario: Explicit local background prefill

- **WHEN** the member selects a supported file and consents to the displayed background processing and retention conditions
- **THEN** the browser encrypts the file and sends the ciphertext to the configured upload origin without family credentials
- **AND** confirmation makes the receipt available for local processing

#### Scenario: Leave and return to a receipt

- **WHEN** the member returns to the corresponding report form within the retention period
- **THEN** the form lists the member's pending receipts and displays processing status
- **AND** an uploaded file with an unacknowledged confirmation can be resumed without re-uploading
- **AND** reopening the receipt for the file still in the form preserves edits if the confirmation response was lost

#### Scenario: Correct suggestions and file a draft

- **WHEN** the member opens the review and the parser has suggested values
- **THEN** the form fills available fields and preserves the member's edits
- **AND** mismatched or unavailable suggestions allow manual entry
- **AND** a reviewed submission saves one reopenable draft with its original, including when a response is lost

#### Scenario: Change account or use manual entry

- **WHEN** the member signs out or changes account
- **THEN** the browser discards the former member's pending upload material and suggestions
- **AND** the existing manual draft and immediate OCR flows remain available under their original conditions
