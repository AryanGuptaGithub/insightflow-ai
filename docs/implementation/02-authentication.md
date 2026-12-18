# 02: Authentication

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).
>
> **Status:** ✅ Implemented and tested (15 HTTP tests + 7 unit tests). 🟡 Gaps: no rate limiting, a login timing difference, an untested concurrent-refresh race, no cleanup of expired tokens, no email verification or password reset.
>
> Background reading: [concepts/jwt-and-refresh-tokens.md](../concepts/jwt-and-refresh-tokens.md)

## 1. What problem does this feature solve?

The API has to know **who is calling** on every request (authentication) before it can decide **what they may do** (authorization, covered in [03-multi-tenancy.md](03-multi-tenancy.md)). Users need to create an account, log in, stay logged in without typing their password repeatedly, and log out.

## 2. Why is this feature needed?

Every tenant-scoped feature depends on `req.userId`. Without trustworthy authentication, tenant isolation means nothing: anyone could claim to be anyone.

## 3. Fundamental concepts (beginner level)

- **Password hashing:** we never store passwords. We store the output of a deliberately **slow** one-way function. To check a login, we hash the attempt and compare. Slowness makes guessing billions of passwords from a stolen database too expensive. **Argon2id** is the current recommended algorithm. It is "memory-hard": each guess needs lots of RAM, which defeats GPU cracking rigs.
- **Salt:** a random value mixed into each hash, so two users with the same password get different hashes. Argon2 does this automatically (hence the test "produces different hashes for the same password").
- **JWT (JSON Web Token):** a signed piece of text, `header.payload.signature`, carrying claims such as `sub` (user id) and `exp` (expiry). Anyone holding the secret can check the signature without touching the database. The payload is **readable by anyone**: it's encoded, not encrypted.
- **Access token vs refresh token:** the access token is short-lived (15 min) and sent on every request. The refresh token is long-lived (30 days), sent **only** to the refresh endpoint, and used to get new access tokens.
- **Rotation:** every time a refresh token is used, it's replaced by a new one and the old one is marked revoked.
- **Reuse detection:** if a *revoked* refresh token is presented again, someone may have stolen it. Revoke the whole **family**: all tokens descended from that login.
- **HttpOnly cookie:** a cookie JavaScript can't read. That protects it from XSS (injected scripts).

## 4. How it works in InsightFlow AI

| Endpoint | Purpose | Auth needed |
|---|---|---|
| `POST /api/v1/auth/register` | Create user; returns access token, sets refresh cookie | none |
| `POST /api/v1/auth/login` | Verify password; same outputs | none |
| `POST /api/v1/auth/refresh` | Rotate refresh token, return a new access token | `refresh_token` cookie |
| `POST /api/v1/auth/logout` | Revoke the token family, clear the cookie | cookie (optional) |
| `GET /api/v1/auth/me` | Return the current user | Bearer access token |

- **Access token:** a JWT (HS256), subject = user id, lifetime `JWT_ACCESS_TTL_SECONDS` (default 900 s = 15 min). Returned in the JSON body. The client keeps it, ideally in memory.
- **Refresh token:** 32 random bytes, base64url-encoded. Only its **SHA-256 hash** is stored, in `refresh_tokens`. Delivered as a cookie: `HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`, `Secure` in production, `Max-Age` = 30 days (`REFRESH_TTL_DAYS`).
- **Families:** each login or registration starts a new `family_id` (a random UUID). Rotations stay in the same family.

## 5. Actual source file paths

| File | Role |
|---|---|
| [auth.routes.ts](../../apps/api/src/modules/auth/auth.routes.ts) | Route table and middleware |
| [auth.controller.ts](../../apps/api/src/modules/auth/auth.controller.ts) | Sets or clears the cookie, shapes responses |
| [auth.service.ts](../../apps/api/src/modules/auth/auth.service.ts) | Register, login, refresh, logout, me |
| [auth.repository.ts](../../apps/api/src/modules/auth/auth.repository.ts) | Prisma queries for users and refresh tokens |
| [middleware/authenticate.ts](../../apps/api/src/middleware/authenticate.ts) | Bearer token check → `req.userId` |
| [utils/password.ts](../../apps/api/src/utils/password.ts) | Argon2id hash and verify |
| [utils/jwt.ts](../../apps/api/src/utils/jwt.ts) | Sign and verify access tokens (jose) |
| [utils/refresh-token.ts](../../apps/api/src/utils/refresh-token.ts) | Random token generation, SHA-256 hashing |
| [packages/shared/src/auth.ts](../../packages/shared/src/auth.ts) | `registerSchema`, `loginSchema` |
| [auth.test.ts](../../apps/api/src/modules/auth/auth.test.ts), [jwt.test.ts](../../apps/api/src/utils/jwt.test.ts), [password.test.ts](../../apps/api/src/utils/password.test.ts) | Tests |

## 6. Important functions and responsibilities

| Function | Responsibility |
|---|---|
| `hashPassword(plain)` / `verifyPassword(hash, plain)` | Argon2id hashing and constant-time verification |
| `signAccessToken(userId)` / `verifyAccessToken(token)` | Create and validate JWTs; verification pins the algorithm to HS256 |
| `generateRefreshToken()` / `hashRefreshToken(token)` | 256-bit random token; SHA-256 hex digest |
| `issueRefreshToken(userId, familyId)` | Create a token, store its hash with an expiry, return the raw token |
| `authService.register/login/refresh/logout/me` | The business rules |
| `authRepository.revokeToken(id)` / `revokeFamily(familyId)` | Mark one token, or all un-revoked tokens in a family, as revoked |
| `authenticate` middleware | Read the Bearer token, verify it, set `req.userId` |

## 7. Step-by-step execution flow

**Register**
1. `validateBody(registerSchema)` trims the name and lower-cases and validates the email. Password must be 8–128 characters.
2. `findUserByEmail` → if a user exists, **409 `EMAIL_TAKEN`**.
3. `hashPassword` (Argon2id) → `createUser`.
4. `signAccessToken(user.id)` and `issueRefreshToken(user.id, randomUUID())` (a new family).
5. The controller pulls `refreshToken` out of the result, puts it **only in the cookie**, and returns `201 { user, accessToken }`.

**Login**: same as register, except step 2 is "find user, verify password". Unknown email and wrong password both return **401 "Invalid email or password"**.

**Refresh**

```mermaid
sequenceDiagram
    autonumber
    participant C as Client (browser)
    participant A as API /auth/refresh
    participant DB as refresh_tokens

    C->>A: POST /auth/refresh (Cookie: refresh_token=T1)
    A->>DB: find by sha256(T1)
    alt not found
        A-->>C: 401 Invalid refresh token
    else revokedAt is set (T1 was already used)
        A->>DB: revoke ALL tokens in T1's family
        A-->>C: 401 Refresh token reuse detected
    else expired
        A-->>C: 401 Refresh token expired
    else valid
        A->>DB: revoke T1
        A->>DB: insert sha256(T2), same family
        A-->>C: 200 { accessToken } + Set-Cookie refresh_token=T2
    end
```

**Logout:** find the token by hash. If it exists, revoke its **whole family**, clear the cookie and return 200. Calling logout without a cookie also returns 200; logout is idempotent.

**Authenticated request:** `authenticate` requires `Authorization: Bearer <jwt>`, verifies the signature, algorithm and expiry, and sets `req.userId = payload.sub`. Any failure → 401.

## 8. Important code snippets

**Refresh with rotation and reuse detection** ([auth.service.ts](../../apps/api/src/modules/auth/auth.service.ts)):

```ts
async refresh(rawToken: string | undefined){
    if(!rawToken) throw unauthorized("Missing refresh token");
    const stored = await authRepository.findRefreshTokenByHash(hashRefreshToken(rawToken));
    if(!stored) throw unauthorized("Invalid refresh token");

    if(stored.revokedAt){
    // Reuse of a rotated token: assume theft, kill the whole session family.
        await authRepository.revokeFamily(stored.familyId);
        throw unauthorized("Refresh token reuse detected");
    }

    if(stored.expiresAt < new Date()) throw unauthorized("Refresh token expired");

    await authRepository.revokeToken(stored.id);
    const refreshToken = await issueRefreshToken(stored.userId, stored.familyId);
    const accessToken = await signAccessToken(stored.userId);
    return { accessToken, refreshToken };
},
```

**Same error for unknown email and wrong password** (from the login method):

```ts
// Same error for unknown email and wrong password, so attackers can't enumerate accounts.
if(!user || !(await verifyPassword(user.passwordHash, input.password))){
    throw unauthorized("Invalid email or password");
}
```

**JWT signing and verification with a pinned algorithm** ([jwt.ts](../../apps/api/src/utils/jwt.ts)):

```ts
export async function signAccessToken(userId: string):  Promise<string> {
    return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${env.JWT_ACCESS_TTL_SECONDS}s`)
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<string> {
    const { payload } = await jwtVerify(token, secret, {algorithms: ["HS256"]});
    if(!payload.sub) throw new Error("Token has no subject");
    return payload.sub;
}
```

**Refresh token generation and storage hash** ([refresh-token.ts](../../apps/api/src/utils/refresh-token.ts)):

```ts
export const generateRefreshToken = (): string => randomBytes(32).toString("base64url");
export const hashRefreshToken = (token: string): string => createHash("sha256").update(token).digest("hex");
```

**Cookie settings** ([auth.controller.ts](../../apps/api/src/modules/auth/auth.controller.ts)):

```ts
res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/v1/auth",
    maxAge: env.REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
});
```

## 9. Technical decisions and why they were made

| Decision | Why it makes sense |
|---|---|
| Argon2id for passwords | The OWASP-recommended default; memory-hard |
| SHA-256 (fast) for refresh tokens | The token is 256 bits of randomness and can't be guessed, so a slow hash adds nothing. The hash only stops a leaked database from yielding usable tokens. |
| Short access token + database-backed refresh token | Access checks need no database lookup, while sessions can still be revoked through the refresh token |
| Rotation + family revocation | Limits the damage from a stolen refresh token and detects theft when the legitimate client and the attacker both use the same token |
| Refresh token only in an HttpOnly cookie, never in the body | Scripts (including XSS) can't read it. The test "keeps the token out of the body" enforces this. |
| `SameSite=Strict` + `Path=/api/v1/auth` | The browser doesn't send the cookie on cross-site requests (CSRF protection), and sends it only to the auth endpoints |
| `algorithms: ["HS256"]` when verifying | Blocks "algorithm confusion" attacks such as `alg: none` |
| Password max length 128 | Caps the work an attacker can force onto the hash function |

The commit history shows the order this was built in: refresh-token model → Argon2 → JWT → validation → repository and service → register/login → tests → refresh/logout → tests → `authenticate` + `/me`.

## 10. Alternative approaches and trade-offs

| Alternative | Trade-off |
|---|---|
| Server-side sessions (session id cookie + Redis store) | Simple revocation, but every request needs a session lookup |
| One long-lived JWT, no refresh token | Simple, but it can't be revoked before it expires |
| Access token in `localStorage` | Survives page reloads, but any XSS can steal it |
| RS256 (public/private key pair) instead of HS256 | Other services can verify with the public key without being able to sign. Unnecessary with only one service. |
| bcrypt instead of Argon2id | Battle-tested, but not memory-hard |
| A managed provider (Auth0, Cognito, Clerk) | Less code and built-in MFA/SSO; costs money and creates vendor lock-in |

## 11. Failure scenarios and edge cases

| Scenario | What happens today |
|---|---|
| Stolen refresh token used after the real user has rotated | The attacker gets 401, and the user's whole family is revoked (tested) |
| Stolen refresh token used **before** the real user rotates | The attacker gets a valid session. The next time the real user refreshes, they present the now-revoked token, reuse is detected, and the family is revoked for both. |
| Two browser tabs refresh at the same moment with the same token | 🔍 Not tested. There's no transaction or row lock. Both requests might succeed (two live tokens), or one might see the token revoked and log the user out. |
| Access token after logout | Stays valid until expiry (up to 15 min). Stateless JWTs can't be recalled. |
| Login timing | 🔍 In one test run, a wrong password took ~68 ms and an unknown email ~2 ms, because no Argon2 work happens for unknown emails. That timing gap can reveal which emails exist. (Register also returns 409 `EMAIL_TAKEN`, so existence is revealed there anyway; a common, accepted trade-off.) |
| Two concurrent registrations with the same email | Both pass the "exists?" check; the second insert hits the unique index → Prisma P2002 → **500**, not 409 |
| Expired and revoked tokens | Never deleted; the table grows |
| User deleted after a token was issued | `authenticate` still accepts the JWT, but `/me` returns 401. (No delete-user endpoint exists.) |
| Secret rotation | One secret, no key id (`kid`). Rotating it logs everyone out. |

## 12. Security considerations

- ✅ Argon2id hashing, generic login error, HttpOnly/SameSite/Path cookie, `Secure` in production, refresh token hashed at rest, algorithm pinning, minimum secret length 32.
- ✅ `passwordHash` never leaves the service: `toPublicUser` returns only `id`, `name`, `email` (tested).
- ⚠️ No rate limiting or lockout on `/login` and `/register`, so online password guessing isn't throttled.
- ⚠️ No email verification, password reset or MFA (not built).
- ⚠️ `cors()` is open with no credentials. A browser frontend on a different origin needs a specific origin plus `credentials: true` to send the cookie.

## 13. Testing approach

[auth.test.ts](../../apps/api/src/modules/auth/auth.test.ts) runs real HTTP requests against the app and a real test database. `beforeEach` deletes organizations, refresh tokens and users, so each test starts clean.

| Group | Tests |
|---|---|
| Register | creates an account without leaking the hash; duplicate email → 409; case-insensitive emails; short password → 422 |
| Login | correct credentials → 200; wrong password and unknown email give the same 401 message |
| Refresh | HttpOnly cookie, no token in the body; rotation changes the cookie; **reuse revokes the family** (old token → 401, then the new token → 401); no cookie → 401; logout invalidates the token |
| `/me` | valid token → 200; missing token → 401; two "reject a bad token" tests (one uses a misspelled `Authorzation` header, so it actually re-tests "missing token") |

Unit tests: [jwt.test.ts](../../apps/api/src/utils/jwt.test.ts) (round-trip, tampered, garbage) and [password.test.ts](../../apps/api/src/utils/password.test.ts) (verify, reject, random salt, `$argon2id$` prefix).

**Not tested:** refresh-token expiry, concurrent refresh, and an expired access token.

## 14. Common interview questions

1. *Why both an access token and a refresh token?* Short-lived access tokens limit the damage of a leak without hitting the database on every request. The refresh token, kept in the database, makes long sessions revocable.
2. *Why hash refresh tokens at all?* If the database leaks, the attacker gets hashes, not usable tokens.
3. *Why SHA-256 for refresh tokens but Argon2 for passwords?* Passwords have low entropy and must be slow to guess. Random 256-bit tokens can't be guessed, so speed doesn't matter.
4. *What is refresh-token reuse detection?* Presenting an already-rotated token means two parties hold it, so revoke the whole family.
5. *Where should a browser keep the access token?* In memory (a JavaScript variable), and get a new one via the cookie on page load. That avoids `localStorage` XSS exposure.
6. *How do you prevent CSRF on `/refresh`?* `SameSite=Strict` stops the browser from sending the cookie on cross-site requests. The endpoint also returns the token in the body, which another site can't read.

## 15. Advanced follow-up questions

- *How would you revoke access tokens immediately?* Keep them very short-lived; keep a denylist of `jti` values in Redis until expiry; or store a per-user `tokenVersion` and check it on each request (adds a lookup).
- *Fix the concurrent-refresh race.* Make the revoke **conditional** inside a transaction: `UPDATE … SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, and continue only if one row changed. Optionally allow a few seconds of grace for the immediately-previous token.
- *Remove the login timing side channel.* When the email is unknown, run `verifyPassword` against a fixed dummy hash so both paths take similar time.
- *How would multiple services verify tokens?* Switch to RS256/EdDSA, publish the public key (JWKS), and add a `kid` header so keys can be rotated.

## 16. Interview explanation (DRAFT: personalize before using)

> "Authentication uses a short-lived JWT access token plus a rotating refresh token. Passwords are hashed with Argon2id. On login, the API returns a 15-minute HS256 access token in the body and sets a 30-day refresh token as an HttpOnly, SameSite-Strict cookie scoped to the auth routes. Only the SHA-256 hash of the refresh token is stored. Every refresh revokes the old token and issues a new one in the same 'family', and if a revoked token is ever presented again, I treat it as theft and revoke the whole family. The integration tests cover that reuse scenario. Things I'd add next: rate limiting on login, a fix for a concurrent-refresh race, and cleanup of expired tokens."
