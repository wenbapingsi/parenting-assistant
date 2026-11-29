## ADDED Requirements

### Requirement: Recoverable encrypted report intake

The service SHALL bind one ASQ-3 or health exam upload to the consenting member, immutable input, staging location and expiry. Confirmation SHALL verify the source and atomically register one job on the verified original.

#### Scenario: The client loses the upload acknowledgement

- **WHEN** the member reopens a receipt after its ciphertext reached storage
- **THEN** the receipt shows the upload and repeated confirmations return the same job

#### Scenario: The client prepares the upload

- **WHEN** the client requests a signed URL
- **THEN** it must supply a lowercase UUIDv4 identical to the value used in the encryption context, and the URL expires by the earlier of the receipt deadline and ten minutes after signing

#### Scenario: A file fails authentication

- **WHEN** the digest matches the uploaded bytes but the authentication tag or declared file type fails verification
- **THEN** confirmation fails and no task or family report is created

#### Scenario: An unfiled upload is cancelled or expires

- **WHEN** the owner cancels the receipt or the applicable retention period elapses
- **THEN** access closes and cleanup reconciles the exact pending objects after outstanding writes are fenced
