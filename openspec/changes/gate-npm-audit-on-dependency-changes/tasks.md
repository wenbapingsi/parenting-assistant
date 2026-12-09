## 1. Dependency audit gate

- [x] Compare npm manifest resolution fields, workspace inventory, lock semantics and npm configuration offline.
- [x] Gate the separate high-severity audit on the verified CI event pair in the same verify checkout.
- [x] Validate synthetic PR merge identity, exact push endpoints and canonical bootstrap, BASE detector execution and control-file drift with offline Git graphs.
- [x] Disable implicit audit across automated installation and pruning.
- [x] Update QA instructions, receipts and traceability, and add offline regression coverage.
