## ADDED Requirements

### Requirement: Resolve same-host document and knowledge services per deployment

The installation SHALL resolve Docling, AnythingLLM and RAGFlow independently from operator settings, using their existing defaults when omitted. It SHALL admit only canonical numeric HTTP loopback origins on an explicit non-default positive port and append the fixed operation paths in the client.

#### Scenario: Deploy services on alternate ports

- **WHEN** the operator configures alternate ports on IPv4 or IPv6 loopback
- **THEN** report previews, background report processing, public reference document parsing, knowledge publication and retrieval use the selected services
- **AND** the authenticated settings and manual status check show their actual targets
- **AND** managed container startup exposes only the selected host binding and checks the matching service

#### Scenario: Protect credentials and existing publications

- **WHEN** the configured origin changes after saving a knowledge credential
- **THEN** the engine appears unconfigured for the new address and the previous credential is withheld
- **AND** protected publications and pending external operations continue to belong to their original origin and workspace, including legacy records at the historical default

#### Scenario: Reject an invalid deployment setting

- **WHEN** a configured value contains credentials, a path, a non-loopback host or an invalid port
- **THEN** configuration fails before any request or container startup and the error omits the supplied value
