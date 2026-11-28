## Why

Reviewing an ASQ-3 report field currently requires reading the same response definition across multiple operations. Health reports and the child profile repeat this pattern.

## What Changes

The offline generator will describe shared business schemas once under OpenAPI components and reference them from the relevant operations. A regression test will compare the expanded operations with those collected from the server.

## Impact

Client developers can follow a named schema to its definition or use the generated TypeScript declarations. The existing commands, checked-in manifest and CI artifact are the delivery points for the contract.
