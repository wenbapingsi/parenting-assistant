## Why

The local real-text Alpha currently makes every browser login depend on a short-lived, single-use
proof file. That boundary is useful for strict authentication testing, but repeatedly issuing and
selecting proof files adds friction to the supervised product-learning loop on one developer Mac.

This change adds an explicitly enabled local quick-login path. The Web UI may offer the two
code-owned Alpha identities as buttons, while the server still establishes the existing bounded
session and derives all later authorization from that session and current database authority.

## What Changes

- Add a default-off `PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN` flag that is valid only with the exact
  listened `real_text_alpha_https` composition on literal loopback.
- Have the normal `alpha:web` wrapper explicitly enable the flag for the supervised local test
  experience.
- Add a read-only login-options projection and a strict quick-login route that accepts only the
  `husband` or `wife` identity enum and maps it to fixed principals on the server.
- Require active database authority before creating a session, then reuse the existing short-lived
  session cookie, CSRF token, recovery, logout, and downstream authorization behavior.
- Keep the proof redemption route unchanged and expose it in the Web UI as the advanced strict
  authentication path.
- Disclose that quick login proves no possession of a member proof: another process or person able
  to reach this local service can select either identity, including the husband/admin identity.

## Capabilities

### New Capabilities

- `local-alpha-quick-login`: Explicitly enabled identity selection for supervised loopback Alpha
  product testing.

### Modified Capabilities

- `local-real-text-alpha`: The browser product loop gains an optional quick-login bootstrap without
  changing proof redemption or any authenticated business route.

## Impact

- Normal local Web UI testing no longer depends on an unexpired proof file.
- The convenience mode deliberately weakens initial member authentication and therefore remains
  unsuitable for LAN, shared-host, unattended, multi-household, or production use.
- Revoked or deleting members remain unable to obtain a usable session because current database
  authority is still required.
- `productionReady` remains `false`.
