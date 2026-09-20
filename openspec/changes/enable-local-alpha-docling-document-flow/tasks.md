## 1. Pinned local sidecar lifecycle — `local-alpha-docling-document-flow`

- [x] 1.1 Add a repository-owned Docling Serve CPU `v1.32.0` Compose profile pinned by immutable digest,
      exact host `127.0.0.1:5002` to container `5001` publication, dedicated bridge network, no
      product credentials/host source
      volume, read-only/tmpfs runtime, bounded resources, and disabled remote/plugin/custom-model paths
- [x] 1.2 Add explicit `alpha:docling:up`, `down`, `doctor`, and `canary` commands where startup waits for
      health and a generated in-memory non-PII PNG conversion before reporting ready
- [x] 1.3 Test exact Compose/lifecycle arguments, image identity, hardening, fixed readiness endpoint,
      source-free synthetic canary, content-free summaries/errors, and request-buffer cleanup

## 2. Exact local Alpha composition — `local-alpha-docling-document-flow`

- [x] 2.1 Construct `DoclingRawDocumentProvider` only in the exact loopback real-text Alpha HTTPS
      composition, pass it through the app boundary, and keep default/production/demo/durable/worker
      compositions unchanged
- [x] 2.2 Add `docling_local` to the owner-persisted parser catalog with fixed local metadata, legacy
      `local_pipeline` defaulting, admin-only mutation, spouse read visibility, and no credential or
      provider call during selection
- [x] 2.3 Compose admitted ASQ-3 PDF/JPEG/PNG preview through Docling -> strict RawDocument v1 ->
      transient bridge -> deterministic mapping -> optional separately consented semantic understanding
- [x] 2.4 On non-abort Docling failure, invoke only geometry-aware `local_pipeline` once, return explicit
      selected/applied/failure provenance, preserve manual entry, and perform no second parser/cloud call

## 3. Web UI and contract verification — `local-alpha-docling-document-flow`,
`local-alpha-asq3-guided-workflow`

- [x] 3.1 Expose one three-choice parser selector in the ASQ-3 form, with local Docling source/health/
      fallback guidance, no parse on selection, and existing husband-edit/wife-read authorization
- [x] 3.2 Request semantic recognized-text disclosure consent separately for each Docling analysis,
      retain local deterministic suggestions when declined, and never request source-cloud consent for
      the local parser
- [x] 3.3 Apply only validated ASQ-3 suggestions to empty fields, show Docling versus local-fallback
      provenance and allowlisted failures, preserve review/reset/stale-response fences, and never
      auto-save or auto-confirm
- [x] 3.4 Add API, provider-admin/vault, HTTPS composition, browser asset, provider, bridge, fallback,
      consent, abort, invalid-output, and zero-preview-write regression coverage

## 4. Documentation and attended rollout — `local-alpha-docling-document-flow`,
`local-alpha-raw-document-parsing`, `document-ingestion`

- [x] 4.1 Update product architecture, ADR history, README, provider matrix, data-retention policy,
      implementation traceability, and local real-text runbook with the exact ASQ-only product flow and
      the remaining generic-document/production limits
- [x] 4.2 Add this change to strict OpenSpec validation and run focused formatting, OpenSpec strict
      validation, and diff checks for the documentation slice
- [x] 4.3 Run the generated non-PII synthetic canary against the actual pinned v1.32.0 digest on host
      `127.0.0.1:5002`: provider version 1.10.0, 2,590 bytes, status ok, one page, three elements/text
      elements, 48 characters and zero tables; warm command wall 5.82 s including provider build, with
      post-run snapshot CPU 8.89%, 1.218 GiB/effective 7.748 GiB memory and 46 PIDs; record no document
      text and do not treat these snapshot values as benchmarks
- [ ] 4.4 After 4.3 succeeds and both-adult/operator prerequisites are confirmed, run one attended real
      ASQ-3 Web UI exercise, manually compare every suggested field with the source, and record only
      content-free quality observations; do not commit the report unless the user separately saves it
- [ ] 4.5 After testing, stop the sidecar, resolve any retained ASQ draft/source through the existing
      lifecycle, and keep production/P2 gates open until representative quality and business-schema
      work is separately reviewed
