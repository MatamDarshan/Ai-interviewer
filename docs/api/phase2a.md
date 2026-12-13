# Phase 2A API Documentation — Authentication, Candidate & Admin

All payloads are validated using Zod schemas from `@interviewer/shared-contracts`.
Errors return the uniform structure:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable description",
    "correlationId": "uuid",
    "details": []
  }
}
```

---

## 1. Authentication & Session Management (`/api/v1/auth`)

- **Access Token:** Short-lived JWT (`HS256`, default 15 min), passed via `Authorization: Bearer <accessToken>`.
- **Refresh Token:** Opaque 48-byte token rotated on every refresh, stored hashed (`SHA-256`) in `refresh_tokens`, delivered via HTTP-only `rt_session` cookie (with optional JSON body fallback for non-browser clients).
- **Reuse Detection:** Replaying an already-rotated refresh token immediately revokes the entire token family, logs `AUTH_TOKEN_REUSE_DETECTED`, and returns `401 TOKEN_REUSE_DETECTED`.
- **Rate Limiting:** Auth mutation endpoints (`/register`, `/login`, `/refresh`) are Redis-rate-limited (20 requests / 60s per IP).

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | Public | Register a new `CANDIDATE` user + profile (password min 8 chars, upper/lower/digit). Sets `rt_session` cookie and returns `AuthSessionResponse` (`201`). |
| `POST` | `/api/v1/auth/login` | Public | Authenticate active user via Argon2id. Sets `rt_session` cookie and returns `AuthSessionResponse` (`200`). |
| `POST` | `/api/v1/auth/refresh` | Cookie / Body | Rotate refresh token and issue a fresh access JWT (`200`). |
| `POST` | `/api/v1/auth/logout` | Optional Bearer + Cookie | Revoke current refresh token and blacklist active access `jti` in Redis (`204`). |
| `POST` | `/api/v1/auth/logout-all` | Bearer | Revoke all active refresh tokens for the user and blacklist current `jti` (`204`). |
| `GET` | `/api/v1/auth/me` | Bearer | Return current `user` and `candidateProfile` (`200`). |
| `GET` | `/api/v1/auth/sessions` | Bearer | List non-revoked active refresh sessions for the user (`200`). |
| `DELETE` | `/api/v1/auth/sessions/:sessionId` | Bearer | Revoke a specific active session owned by the user (`204`). |

---

## 2. Candidate Profile & Consent (`/api/v1/candidates`)

Requires `Authorization: Bearer <token>` and role `CANDIDATE` or `ADMIN`.

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/candidates/me` | Get authenticated candidate's profile (`200`). |
| `PATCH` | `/api/v1/candidates/me` | Update `fullName`, `yearsExperience`, and/or `targetRoles` (`200`). Audited as `CANDIDATE_PROFILE_UPDATED`. |
| `GET` | `/api/v1/candidates/me/consents` | Return `latestByType` map and chronological `history` (`200`). |
| `POST` | `/api/v1/candidates/me/consents` | Record `MICROPHONE_STREAMING`, `TRANSCRIPT_RETENTION`, or `DATA_PROCESSING` consent (`granted: boolean`, optional owned `sessionId`) (`201`). Stores HMAC-hashed IP only. |

---

## 3. Administration & Audit (`/api/v1/admin`)

Requires `Authorization: Bearer <token>` and role `ADMIN` (`403 FORBIDDEN` for `CANDIDATE` or `REVIEWER`).

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/admin/users?limit=25&offset=0` | Paginated user list without password hashes (`200`). |
| `PATCH` | `/api/v1/admin/users/:id/role` | Update user role (`CANDIDATE` \| `REVIEWER` \| `ADMIN`). Blocks demoting the last active admin (`200`). |
| `PATCH` | `/api/v1/admin/users/:id/status` | Activate/deactivate user (`isActive`). Blocks self-deactivation; revokes active refresh tokens on deactivation (`200`). |
| `GET` | `/api/v1/admin/audit-logs?limit=25&offset=0&action=&actorUserId=&resourceType=` | Query append-only audit logs (`200`). |
| `GET` | `/api/v1/admin/config` | List all `SystemConfig` entries (`200`). |
| `PUT` | `/api/v1/admin/config/:key` | Upsert a `SystemConfig` entry (`200`). Audited as `ADMIN_CONFIG_UPDATED`. |
