## Why

One installation may need different host ports for local document and knowledge services. A Web status card, an OCR worker and the knowledge client must agree about the destination.

## What Changes

Add three independently configurable deployment origins. Use them for document conversion, knowledge requests, service readiness and managed container port publication. Bind credentials and published reference material to the selected local destination. Preserve the default addresses for existing installations.

## Impact

Execution Brief 3.5/B7 completes the service-address portion of stages 1–3. Administration remains available through the existing Web interface. The change uses the existing vault and catalog formats with backwards-compatible metadata.
