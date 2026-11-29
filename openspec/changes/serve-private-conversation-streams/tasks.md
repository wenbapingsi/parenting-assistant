## 1. Ship the F5 server contract

- [x] Register final-only and replay SSE on the two writes and document the wire and decoded event types in OpenAPI.
- [x] Add member-scoped read-only receipt lookup and preserve the existing JSON responses.
- [x] Protect generation, final commit and deletion across Web processes, including revocation, disconnection and lock loss.
- [x] Exercise the server, real TLS and PostgreSQL using a synthetic member and a controlled provider.
