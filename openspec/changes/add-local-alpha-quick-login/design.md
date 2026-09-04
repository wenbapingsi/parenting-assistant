## Context

The Alpha already has a narrow proof-redemption route that consumes a registered bearer once and
issues a short session cookie plus a CSRF token. The browser then uses session-derived principals;
provider administration and private turns never trust a caller-supplied member ID or role.

For repeated supervised testing, the proof file is now the largest usability obstacle. A separate
quick-login bootstrap can remove that step without duplicating the session system or widening the
authenticated business APIs, provided the weaker trust claim is explicit and mechanically limited
to the exact local Alpha listener.

## Decisions

### Use an explicit, composition-bound flag

`PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN` defaults to `false`. Enabling it without
`PA_LOCAL_REAL_TEXT_ALPHA=true` is invalid, and runtime composition accepts it only for
`real_text_alpha_https`. The normal `alpha:web` wrapper sets it deliberately; synthetic, demo,
unlistened, durable, production, non-loopback, and alternate-port compositions do not inherit it.

This flag is a product-test trust decision, not a generic development authentication switch.

### Accept only a local identity enum

The quick route accepts a strict object containing exactly `identity: "husband" | "wife"`. The
server maps that enum to its two fixed Alpha principals. It does not accept a UUID, household ID,
role, administrator bit, session duration, redirect, or arbitrary principal supplied by the
browser.

Before issuing a session, the route asks the runtime database whether the mapped member still has
active household authority. Revoked, deleting, unknown, or database-unavailable authority fails
closed.

### Reuse the existing session boundary

Successful quick login calls the same session issuer as proof redemption. Cookie name and flags,
short TTL, CSRF token, session recovery, logout, renewal behavior, authenticated route guards, and
database authorization remain identical. No downstream route receives or trusts the quick-login
enum.

### Preserve proof login as the strict path

The existing proof endpoint retains its exact schema, persistent single-use consumption, expiry,
and replay behavior. Quick login is a separately named route; proof errors never fall through to
it. The browser keeps proof import in an advanced section so authentication behavior can still be
tested independently.

### Show the weaker trust claim in the product

The login screen states that quick mode verifies only a selected local identity. Loopback, TLS,
same-origin checks, CSRF, and active database authority remain useful boundaries, but they do not
prove who is operating the machine. A local process capable of reproducing the request can choose
the husband/admin identity. This is accepted only for attended testing on a trusted, single-user
machine and does not qualify as production authentication evidence.

## Non-goals

- Password, passkey, operating-system account, OAuth, or remote identity integration
- LAN or Internet access, a configurable host/port, shared-machine security, or production login
- Caller-selected UUIDs, roles, permissions, households, or session lifetimes
- Removing, weakening, auto-consuming, or silently falling back from proof redemption
- Changing provider, private-turn, consent, deletion, retention, or member-isolation authorization
