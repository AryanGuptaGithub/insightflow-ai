# JWT and Refresh Tokens

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Concepts are linked to real files at commit `3e005e9`. The implementation walkthrough is in [02-authentication.md](../implementation/02-authentication.md).

## The problem tokens solve

HTTP is stateless: each request arrives on its own. After a user logs in, every later request needs to prove "I'm still that user" **without sending the password again**. Two classic answers:

1. **Server-side sessions:** the server stores `sessionId → userId` and gives the client a random `sessionId` cookie. Every request needs a lookup.
2. **Tokens (JWT):** the server gives the client a **signed** statement, "this is user 42, valid until 10:15". The server checks the signature mathematically; no lookup is needed.

InsightFlow uses **both ideas**: a JWT for everyday requests, and a database-backed refresh token for long sessions.

## Anatomy of a JWT

A JWT is three base64url-encoded parts joined by dots: `header.payload.signature`.

```text
eyJhbGciOiJIUzI1NiJ9 . eyJzdWIiOiI1NTgx…IiwiaWF0IjoxNzk3…LCJleHAiOjE3OTc…fQ . 3q9M…
   header                         payload                                    signature
{ "alg": "HS256" }     { "sub": "<user uuid>", "iat": 1797…, "exp": 1797… }   HMAC-SHA256(header.payload, secret)
```

| Claim | Meaning | Set by |
|---|---|---|
| `sub` (subject) | who the token is about: the user id | `.setSubject(userId)` |
| `iat` (issued at) | when it was created | `.setIssuedAt()` |
| `exp` (expires) | when it stops being valid | `.setExpirationTime("900s")` |

**Important:** the payload is **encoded, not encrypted**. Anyone can decode it and read the user id. Never put secrets in a JWT. The **signature** is what stops tampering: changing any character in the payload makes the signature invalid (tested in [jwt.test.ts](../../apps/api/src/utils/jwt.test.ts): "reject a tampared token").

## HS256: symmetric signing

**HS256** = HMAC with SHA-256, using one shared secret (`JWT_ACCESS_SECRET`, at least 32 characters, enforced by the env schema). The same secret **signs and verifies**.

- ✅ Simple and fast; fine when one service both issues and checks tokens.
- ❌ Every verifier can also *forge* tokens. With several services, use an **asymmetric** algorithm (RS256, ES256, EdDSA): sign with a private key, verify with a public key.

### Algorithm pinning

```ts
// apps/api/src/utils/jwt.ts
const { payload } = await jwtVerify(token, secret, {algorithms: ["HS256"]});
```

Old JWT libraries trusted the token's own `alg` header. Attackers sent `alg: "none"` (no signature) or swapped RS256 for HS256 using the public key as the HMAC secret. **Pinning `algorithms: ["HS256"]`** rejects anything else. The `jose` library verifies `exp` automatically.

## Why not just one long-lived JWT?

Because **a JWT can't be revoked**. Once issued, it's valid until `exp`. Logout, password changes, or a stolen laptop can't recall it. The standard compromise:

| | Access token | Refresh token |
|---|---|---|
| Format here | JWT (HS256) | 32 random bytes, base64url ("opaque") |
| Lifetime here | 15 min (`JWT_ACCESS_TTL_SECONDS=900`) | 30 days (`REFRESH_TTL_DAYS=30`) |
| Sent with | every API request (`Authorization: Bearer`) | **only** `POST /auth/refresh` and `/auth/logout` (cookie path) |
| Checked by | signature + expiry (no database) | database lookup by SHA-256 hash |
| Revocable? | no (it just expires) | yes (`revoked_at`) |
| Where the client keeps it | memory | HttpOnly cookie |

The short access token limits the damage window. The refresh token gives long sessions that **can** be revoked.

## Rotation and reuse detection

**Rotation:** every refresh returns a **new** refresh token and revokes the old one. A stolen token is only useful until the real client's next refresh.

**Reuse detection:** if an already-revoked token shows up, two parties held it (the real client and a thief). The server can't tell which is which, so it **revokes the whole family**, every token descended from that login, forcing a fresh login.

```mermaid
sequenceDiagram
    autonumber
    participant U as Real user
    participant X as Attacker (stole R1)
    participant A as API

    U->>A: refresh with R1
    A-->>U: R2 (R1 revoked)
    X->>A: refresh with R1 (already revoked)
    A->>A: reuse detected → revoke family (R2 too)
    A-->>X: 401 Refresh token reuse detected
    U->>A: refresh with R2
    A-->>U: 401 (family revoked) → user must log in again
```

This exact sequence is an integration test: "revokes the whole family when an old token is reused" in [auth.test.ts](../../apps/api/src/modules/auth/auth.test.ts).

**Families in the schema:** `refresh_tokens.family_id` (indexed). Each login or registration starts a family with `randomUUID()`; rotations keep it.

## Why hash refresh tokens, and why SHA-256 is enough

The database stores `sha256(token)`, never the token. If the database leaks, attackers can't use the stored values.

Passwords need **slow** hashes (Argon2id) because people choose guessable passwords. A refresh token is **256 bits of randomness**: 2^256 possibilities can't be brute-forced at any speed, so a fast hash is enough and keeps lookups cheap.

## Where to store tokens in a browser

| Storage | XSS (injected script) can steal it? | Sent automatically (CSRF risk)? |
|---|---|---|
| `localStorage` | **yes** | no |
| JavaScript memory | yes, while the page is open | no |
| HttpOnly cookie | **no** | **yes**, so mitigate CSRF |

This project's design:
- The **refresh token is in an HttpOnly cookie**, so scripts can't read it.
- The **access token is returned in the JSON body**, so the future frontend can keep it in memory and lose nothing on reload (it refreshes on load).

### Cookie flags (from [auth.controller.ts](../../apps/api/src/modules/auth/auth.controller.ts))

| Flag | Value | Effect |
|---|---|---|
| `httpOnly` | true | JavaScript can't read the cookie |
| `secure` | true in production | Sent only over HTTPS (off locally, because localhost is HTTP) |
| `sameSite` | `"strict"` | Never sent on requests started from another site. The main **CSRF** defence. |
| `path` | `/api/v1/auth` | Sent only to auth endpoints, not to every API call |
| `maxAge` | 30 days | Matches the database expiry |

**CSRF (Cross-Site Request Forgery):** a malicious site makes the victim's browser send a request to your API, and the browser automatically attaches your cookies. `SameSite=Strict` stops the cookie being attached to cross-site requests.

## Known limitations in this implementation

- An access token stays valid for up to 15 minutes after logout.
- Concurrent refreshes with the same token (two tabs) aren't coordinated. 🔍 They could cause a false "reuse detected" logout.
- One secret, no key id (`kid`): rotating the secret invalidates every access token at once.
- Expired and revoked refresh tokens are never deleted.
- No rate limiting on login.

## Common interview questions

1. *What's inside a JWT? Is it encrypted?* Header, payload and signature, base64url-encoded. Signed, not encrypted (JWE is the encrypted variant).
2. *How do you log out with JWTs?* You can't recall the access token. Revoke the refresh token (here, its whole family), clear the cookie, keep access tokens short.
3. *Why rotate refresh tokens?* So a stolen refresh token quickly becomes useless, and so reuse can be detected.
4. *Why `SameSite=Strict`?* CSRF protection for the cookie-authenticated refresh endpoint.
5. *HS256 vs RS256?* Shared secret vs key pair. RS256 lets other services verify without being able to sign.

## Advanced follow-ups

- *Instant revocation of access tokens?* A `jti` denylist in Redis (with a TTL equal to the token's remaining life), or a per-user `tokenVersion` claim checked against the database or cache. Both add a lookup, partly giving up statelessness.
- *Race-free rotation?* Make it conditional: `UPDATE … SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING …` inside a transaction. If zero rows change, treat it as a lost race, or allow a short grace window.
- *Key rotation?* Add `kid` to the header, keep the old and new keys during a transition, publish public keys (JWKS) if asymmetric.
