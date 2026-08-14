# ADR 0001: TypeScript monorepo is the implementation baseline

- Status: accepted
- Date: 2026-08-14
- Owner: repository maintainers
- Revisit when: a provider requires local ML/document processing that cannot reasonably run behind a TypeScript adapter

## Context

OpenSpec selects an active-LTS Node.js runtime, strict TypeScript, a modular monorepo, separate API/worker processes, and a responsive web application. The received repository instead contained a small FastAPI/JSON prototype without authentication, household scoping, a medical-safety control plane, reliable persistence, or an asynchronous channel ledger.

The new implementation is derived independently from OpenSpec and the accepted product architecture/roadmap. The prototype is not an architecture, contract, behavior, or test-oracle input.

## Decision

The product implementation uses the OpenSpec TypeScript monorepo layout under `apps/` and `packages/`. Node.js 24 is pinned because it is the active LTS line on this decision date. Production state belongs in PostgreSQL; Redis is coordination only; sensitive file content belongs in private object storage.

The Python prototype remains temporarily in place as a read-only historical artifact. It is not production-capable, must not be exposed to real family data, and is not consulted when designing the TypeScript product. Moving or removing it is a separate archival decision and does not gate implementation.

## Consequences

- New work targets the TypeScript packages, not the Python JSON stores.
- Historical files coexist temporarily with the independently designed product implementation.
- Release checks must fail if an unverified channel, model provider, or health-answer capability is enabled.
