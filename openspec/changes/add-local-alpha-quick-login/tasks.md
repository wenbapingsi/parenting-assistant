## 1. Bound the quick-login composition

- [x] 1.1 Add a default-off quick-login configuration flag that requires the real-text Alpha
- [x] 1.2 Allow the flag only in the exact loopback HTTPS composition and enable it explicitly in
      `alpha:web`

## 2. Reuse the authenticated product loop

- [x] 2.1 Add strict login-options and identity-session routes for the fixed husband/wife enum
- [x] 2.2 Map identities server-side, require active database authority, and reuse session/CSRF
- [x] 2.3 Keep proof redemption unchanged as the advanced strict authentication route
- [x] 2.4 Update the Web UI with identity buttons and an explicit local trust disclosure

## 3. Verification and handoff

- [x] 3.1 Test configuration rejection, exact composition wiring, route schemas, authority failure,
      both identities, and unchanged proof login
- [x] 3.2 Update the local runbook and repository overview for the quick path and its trust tradeoff
- [x] 3.3 Run repository checks and exercise quick login over the real loopback TLS listener
- [x] 3.4 Keep all status and documentation explicit that `productionReady=false`
- [x] 3.5 Allow exact external top-level navigation to the public document while retaining
      same-origin subresource/API and Origin/CSRF mutation boundaries
