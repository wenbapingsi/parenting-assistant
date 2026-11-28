## Why

An older snapshot can contain a report or upload that was subsequently deleted. A retired object version alone cannot establish a report deletion because replacing an original also retires a version.

## What Changes

Record physical primary identity and WAL position in new paired backups. Add a separately retained deletion checkpoint captured from the authoritative database. Apply the verified cutoff during a fresh offline restore. Offer verification of remaining originals with an independently supplied keyring.

## Impact

This uses schema 0029 and the existing maintenance purge function. Plain restores of v1 backups remain available. Publication, later report edits and credential-rotation replay are outside this change.
