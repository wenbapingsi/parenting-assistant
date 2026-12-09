## Why

The project needs a high-severity dependency audit when npm inputs change. Source and documentation updates can use the offline comparison without sending an inventory to the npm registry.

## What Changes

Compare committed npm dependency inputs using immutable Git objects. CI and independent QA use the same offline classifier. Run the explicit high-severity audit when dependency changes trigger it, subject to the applicable QA authorization. Disable implicit audit in automated npm installs and pruning.

## Impact

This change affects CI, QA receipts, and image build commands. It changes neither dependencies nor application data or APIs.
