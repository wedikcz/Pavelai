# Security Summary

**Reviewed Files**: 16
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Demo Account Authentication | `server.ts` | 308 | The demo login endpoint looked up any email in the user table and only fell back to the demo owner if not found, allowing unauthenticated session issuance for newly registered non-demo accounts by supplying their email. | High | Fixed | Restricted `/api/auth/demo` strictly to an explicit allowlist of seeded demo user IDs and returned HTTP 403 for any non-demo email. |
| Invite Acceptance on Registration | `server.ts` | 405 | Registering a new account automatically accepted pending workspace invites matching the supplied email without verifying the invite token, enabling role hijacking (such as `admin`) for any unverified email registration. | High | Fixed | Required a matching `inviteToken` alongside the invited email before accepting any pending workspace invite during registration. |
| Billing Webhook Signature Enforcement | `server.ts` | 1146 | External billing webhook requests bypassed signature validation whenever `BILLING_WEBHOOK_SECRET` was unset, allowing unauthenticated callers to mint credits on any workspace. | High | Fixed | Required `BILLING_WEBHOOK_SECRET` and a valid HMAC-SHA256 `x-pavelai-signature` on `/api/webhooks/billing` (returning HTTP 503/401 otherwise), and moved local-first idempotency testing to an authenticated, RBAC-protected workspace route (`billing:manage`). |
| Role Escalation Guard | `server.ts` | 1249 | Workspace `admin` members holding `team:manage_roles` could assign the `owner` role to themselves or modify an existing `owner` role. | Medium | Fixed | Restricted assigning or modifying the `owner` role strictly to authenticated `owner` members, returning HTTP 403 for non-owners. |
| Network Filter IPv4-Mapped IPv6 Bypass | `server/lib/policy.ts` | 140 | IPv4-mapped IPv6 addresses (`::ffff:127.0.0.1`, normalized by Node URL as `::ffff:7f00:1`) and unspecified `::` bypassed private/loopback host checks, and blank or `*` allowlist entries were not filtered. | Medium | Fixed | Added IPv6 unspecified and `::ffff:*` (dotted and hex) private-range decoding to `isPrivateOrLoopbackIp` and filtered empty, wildcard, and private entries from `allowlistedHosts`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Zero-API-Key & Server Secrets | `server/lib/aiGateway.ts` | All optional provider secrets stay exclusively in server `process.env`; in `localFirstMode`, fallback stays purely local (`local_ollama` or deterministic engine) without implicit external calls or browser-exposed keys. |
| Multi-Tenant Isolation & RBAC | `server.ts`, `server/lib/policy.ts` | Every protected route enforces `requireAuth`, strict `workspaceId` membership filtering, and role permission matrix (`viewer`, `operator`, `admin`, `owner`). |
| T2–T4 Approval & Tool Binding | `server/lib/policy.ts`, `server/lib/orchestrator.ts` | Unknown tools and active kill-switch deny execution immediately; T3/T4 steps (and T2 when `strictT2Approval` is enabled) pause for human approval bound to exact `toolName` and `targetResource`. |
| Session & Password Handling | `server/lib/store.ts`, `server.ts` | User passwords are hashed with per-user random salt via `scrypt` and compared with `timingSafeEqual`; session tokens are hashed with SHA-256 and transmitted via `HttpOnly` cookies / in-memory Bearer headers with CSRF origin/header checks. |
| Dependency Audit | `bun.lock` | `bun audit` checked 262 packages and reported 0 known vulnerabilities. |

---

## PoC Verification

### Unauthenticated Non-Demo Login via `/api/auth/demo`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Authentication Bypass on Demo Endpoint |
| Impact | High |
| Affected File | `server.ts:308` |
| Test Scenario | `POST /api/auth/demo` with `{"email":"secops@pavelai.cz"}` after registering `secops@pavelai.cz` as a regular user |

#### How It Was Fixed
Restricted demo user lookup in `/api/auth/demo` strictly to `DEMO_USER_IDS` (`usr_demo_owner`, `usr_demo_operator`, `usr_demo_viewer`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller sends `POST /api/auth/demo` with `{"email":"secops@pavelai.cz"}` | Request enters `/api/auth/demo` handler |
| 2 | `db.users.filter((u) => DEMO_USER_IDS.has(u.id))` excludes registered non-demo accounts at `server.ts:315` | `user` evaluates to `undefined` (`found = null`) |
| 3 | Handler reaches `if (!found)` guard at `server.ts:321` | **Rejected with HTTP 403** |

#### Conclusion
**Fix Verified** - The demo endpoint cannot issue sessions for registered non-demo users.

---

### Admin Invite Hijacking via Unverified Email Registration

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unauthorized Role Assignment on Registration |
| Impact | High |
| Affected File | `server.ts:405` |
| Test Scenario | `POST /api/auth/register` with `{"email":"secops@pavelai.cz"}` (matching a pending `admin` invite) without `inviteToken` |

#### How It Was Fixed
Registration only accepts a pending workspace invite when the caller supplies the matching secret `inviteToken`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller registers `secops@pavelai.cz` without `inviteToken` | Account is created with its own isolated workspace |
| 2 | Guard `if (parsed.data.inviteToken)` at `server.ts:406` skips invite acceptance | Pending `admin` membership is NOT added |
| 3 | Caller requests `GET /api/workspaces/ws_pavelai_core/overview` | **Rejected with HTTP 403** |

#### Conclusion
**Fix Verified** - Pending workspace invites cannot be claimed merely by registering with a matching email address.

---

### Unauthenticated Billing Credit Minting on `/api/webhooks/billing`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Webhook Secret & Signature Enforcement |
| Impact | High |
| Affected File | `server.ts:1146` |
| Test Scenario | `POST /api/webhooks/billing` without `BILLING_WEBHOOK_SECRET` configured or with an invalid `x-pavelai-signature` |

#### How It Was Fixed
Made `BILLING_WEBHOOK_SECRET` and HMAC-SHA256 verification mandatory on `/api/webhooks/billing`, and added an authenticated `billing:manage` route (`/api/workspaces/:workspaceId/billing/test-webhook`) for local-first idempotency tests.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `POST /api/webhooks/billing` arrives without server secret configured | Blocked at `if (!webhookSecret)` (`server.ts:1150`) with **HTTP 503** |
| 2 | Request arrives with `BILLING_WEBHOOK_SECRET` set and forged signature `sha256=invalid` | Blocked at `verifyWebhookSignature` (`server.ts:1157`) with **HTTP 401** |
| 3 | Authenticated `owner` tests idempotency via `/api/workspaces/:workspaceId/billing/test-webhook` | Protected by `requireAuth` + `billing:manage` and idempotency key |

#### Conclusion
**Fix Verified** - Credits cannot be added via `/api/webhooks/billing` without both a configured server secret and a valid HMAC-SHA256 signature.

---

### Admin Self-Escalation to Owner Role

#### Summary
| Field | Value |
|---|---|
| Issue Type | Privilege Escalation in Role Management |
| Impact | Medium |
| Affected File | `server.ts:1249` |
| Test Scenario | Authenticated `admin` sends `PATCH /api/workspaces/ws_pavelai_core/members/:memberId/role` with `{"role":"owner"}` |

#### How It Was Fixed
Added an explicit server-side check requiring `req.membership.role === 'owner'` whenever the target member is an `owner` or the requested role is `owner`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `admin` passes `team:manage_roles` check and enters role update transaction | Handler reads `target` member |
| 2 | Condition `(parsed.data.role === 'owner' || target.role === 'owner') && req.membership!.role !== 'owner'` matches at `server.ts:1249` | Mutation aborts before modifying `target.role` |
| 3 | Response returned to caller | **Rejected with HTTP 403** |

#### Conclusion
**Fix Verified** - Only an existing workspace `owner` can grant or modify the `owner` role.

---

### IPv4-Mapped IPv6 Address Bypass in Outbound URL Filter

#### Summary
| Field | Value |
|---|---|
| Issue Type | Network Allowlist / Internal Address Validation Bypass |
| Impact | Medium |
| Affected File | `server/lib/policy.ts:140` |
| Test Scenario | `validateSafeExternalUrl('http://[::ffff:127.0.0.1]/admin', 'open', [])` and `http://[::ffff:169.254.169.254]/latest/meta-data/` |

#### How It Was Fixed
Added IPv6 unspecified (`::`) and IPv4-mapped IPv6 (`::ffff:*` in both dotted and Node URL hex-pair forms) validation to `isPrivateOrLoopbackIp`, and stripped invalid/wildcard entries from `allowlistedHosts`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `new URL('http://[::ffff:127.0.0.1]/admin')` normalizes hostname to `[::ffff:7f00:1]` | Hostname enters `isPrivateOrLoopbackIp` |
| 2 | Hex-pair parser at `server/lib/policy.ts:175` decodes `7f00:1` to `[127, 0, 0, 1]` and checks `isPrivateIpv4Octets` | Returns `true` (internal address) |
| 3 | `validateSafeExternalUrl` rejects URL | **Blocked (`allowed: false`)** |

#### Conclusion
**Fix Verified** - IPv4-mapped IPv6 internal, loopback, and metadata addresses are blocked in both `allowlist` and `open` network scopes.
