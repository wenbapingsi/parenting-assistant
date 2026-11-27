# ADR: Compose local Docling only into the supervised ASQ-3 preview

- Status: accepted for attended local Alpha testing
- Date: 2026-09-11
- Scope: exact loopback Web ASQ-3 preview, pinned local sidecar, and local OCR fallback

## Context

[`local-alpha-docling-raw-document`](local-alpha-docling-raw-document.md) introduced a strict
provider-neutral `RawDocument v1`, a bounded Docling adapter, and a transient compatibility bridge,
but deliberately left them outside the Web product. That foundation proved table evidence could
preserve five distinct ASQ rows and keep a health-exam shape `unknown`; it did not let the family test
an actual ASQ report through the existing review workflow.

The Alpha already owns the needed product controls: an ASQ-only source/form, an independently selected
document parser, explicit recognition, deterministic/semantic candidate validation, empty-field
prefill, spouse source comparison, and separate save/confirm operations. The missing decision is how
to compose Docling without turning a local experiment into generic ingestion or a hidden cloud
fallback.

## Decision

Add fixed parser ID `docling_local` beside `local_pipeline` and `qwen_ocr`. A current system administrator may apply
the selection in the ASQ-3 form and the wife may view it. Selection persists in the existing owner-only
provider vault but invokes no service, reads no source, and does not change the chat provider.

Only the exact loopback `real_text_alpha_https` composition constructs
`DoclingRawDocumentProvider`. One explicit ASQ preview sends an admitted PDF/JPEG/PNG to the fixed host
endpoint `http://127.0.0.1:5002/v1/convert/file`, requires `RawDocument v1`, then uses the existing
app-internal bridge, deterministic ASQ mapper, and optional evidence-grounded semantic understanding.
The browser applies only validated suggestions to empty fields. Preview has no repository authority;
the user must separately compare the source, save a draft, and obtain spouse confirmation.

Original bytes remain on the machine, although they cross browser/Node/Docling processes. If the
selected approved generation provider is available, recognized evidence may reach it only after a new
per-request confirmation. Cancelling that disclosure keeps deterministic local results. Semantic
analysis receives no source bytes or provider-native Docling JSON.

On a non-abort Docling failure, invoke the geometry-aware local Vision OCR once and return fixed
`docling_local -> local_pipeline` provenance. Do not retry Docling, send the source to Qwen/Alibaba/a
generation provider, or invoke another OCR/parser. An abort stops without fallback; a second local
failure leaves manual entry.

Ship one separate Compose profile pinned to Docling Serve CPU `v1.32.0` plus immutable digest
`sha256:576fc2074ac77bcfbf3fe27633aa0dd89b452a170b2cd31689c8751e94d60f7a`. Host
`127.0.0.1:5002` maps to container port `5001`; container health remains internal port `5001`. The
profile uses a dedicated bridge, read-only root, tmpfs scratch/cache, fixed resources, no product
credentials or host report mount, and disables remote services, plugins, custom model configuration,
UI, and artifact storage. The dedicated bridge is not an outbound firewall, so the local-processing
claim also depends on those disabled paths, no remote source URL, and an unchanged fixed profile.

`alpha:docling:up` waits for health and then requires a generated in-memory non-PII PNG to convert
through the real provider contract before reporting started. `doctor`, `canary`, `inspect`, and `down`
are explicit operator commands. A report request never installs, pulls, downloads a model, or fetches
a URL. A first image pull is an operator setup action.

## Consequences

- A user can compare Docling against the existing local/Qwen choices inside the same ASQ review UI.
- RawDocument becomes a real consumer boundary without leaking Docling JSON into business code.
- Docling source locality and optional cloud semantic disclosure remain separate, visible decisions.
- A stopped or broken sidecar does not remove ASQ functionality because one local Vision fallback and
  manual entry remain.
- Runtime status in the selector means the adapter is composed, not that the sidecar is continuously
  healthy; the request is the final readiness check.
- Sidecar image size, startup time, CPU/RAM use, local Docker networking, and a second process become
  operator concerns.
- This adds no general Business Schema. Health-exam and other documents remain `unknown` with no form,
  persistence, or answer use.
- It adds no production permission. Default/production composition and production OCR requirements
  are unchanged.
- The actual pinned synthetic canary completed on 2026-09-11: provider version `1.10.0`, 2,590-byte
  generated PNG, one page, three elements/text elements, 48 characters, and zero tables. A warm command
  took 5.82 seconds including provider build; a post-run snapshot showed CPU 8.89%, 1.218 GiB/effective
  7.748 GiB memory, and 46 PIDs. These are content-free single-machine observations, not benchmarks.
  A later family ASQ test remains product-learning evidence, not representative accuracy or clinical proof.

## Rejected alternatives

- **Replace local Vision:** rejected because a stable on-device fallback is necessary while the
  experimental sidecar is absent or fails.
- **Fallback to Qwen:** rejected because local parser failure must not escalate source disclosure.
- **Continuously poll health from the browser:** rejected because it is noisy and still races the
  actual request; parse-time failure already has explicit recovery.
- **Use host port 5001:** rejected after read-only host inspection found it already occupied by an
  unrelated user process. The project does not stop or replace that process and instead owns `5002`.
- **Use an internal Docker network:** rejected after real Docker Desktop testing showed the host-published
  loopback path was not usable for this sidecar profile. A dedicated bridge is used, without claiming
  outbound network isolation.
- **Add standalone PaddleOCR or generic schemas now:** rejected because Docling already owns its
  configured OCR stage and this slice is for ASQ workflow learning, not provider ensembles or
  health-report product design.

## Follow-up

The non-PII pinned sidecar canary is recorded above. A consenting family may now exercise one real ASQ
report in the Web UI and record only content-free quality observations. Stop the sidecar afterward.
General documents require a separately versioned Business Schema registry,
validation, authorization, review, lifecycle, and persistence change.

## References

- [RawDocument foundation ADR](local-alpha-docling-raw-document.md)
- [Docling product-flow OpenSpec](../../openspec/changes/enable-local-alpha-docling-document-flow/)
- [Local real-text Alpha runbook](../runbooks/local-real-text-alpha.md)
