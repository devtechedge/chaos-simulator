# Security Assessment - Chaos Simulator

**Date:** 2026-09-06
**Revised:** 2026-12-30 (CSP, immutable static caching, pure engine state transitions, dependency audit)
**Scope:** Auth, injection, XSS, CSP and HTTP headers, dependency risk, network exposure, secrets hygiene
**Context:** The public deploy is a **client-side simulation** on Vercel. This repository ships the
dashboard only: there is no Socket.io server, no `/api` routes, and no rewrite to a local engine.

> **Revision note.** Earlier revisions described a local Bun + Socket.io chaos engine and a
> `next.config.ts` rewrite proxying `/socket.io/*` to `localhost:3030`. That engine is not part of
> this repository and Vercel's serverless runtime cannot host a long-lived socket server, so the
> rewrite was dead config and has been removed. Sections about a local control plane are kept as
> guidance for anyone who adds one later, and are marked as such.

---

## Executive summary

| Area | Risk | Notes |
|------|------|--------|
| Authentication | **N/A (by design)** | No user login; public demo dashboard |
| Authorization | **N/A** | No server-side control plane in this repo |
| XSS | **Low** | React text escaping; CSP restricts scripts to self + inline and blocks plugins/framing |
| Injection (SQL) | **N/A** | No database; Prisma/SQLite template removed |
| HTTP headers | **Hardened** | CSP, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, COOP, HSTS, Referrer-Policy, Permissions-Policy |
| Dependency CVEs | **Production 0** | `bun audit --production` clean; 2 moderate build-time lint `minimatch` advisories accepted (see §4) |
| Secrets in repo | **Low** | `.env*` gitignored; `.env.example` states no env vars are needed |
| CORS | **N/A** | No server, so no credentialed cross-origin surface |
| Build config | **Hardened** | `ignoreBuildErrors` is **false**, `strict` + `noImplicitAny`, `reactStrictMode: true`, lint clean in CI |

**Overall (public Vercel demo):** Low residual risk. The product is a browser-only simulation with
no backend secrets and no auth boundary to break.

**If a real control plane is added later:** it becomes an unauthenticated control plane over
services unless auth and a locked origin are added first. Treat port 3030 and any socket endpoint
as private by default.

---

## 1. Authentication & session

**Findings**
- Public site requires no login (expected for a portfolio telemetry demo).
- Template leftovers (`next-auth`, Prisma `User`/`Post`) have been **removed**.

**Verdict:** Auth is intentionally absent for the demo. Do not claim "secured with NextAuth".

**If auth is added later:** protect any mutating API or socket events with session checks; never
rely on client-only flags.

---

## 2. Injection (command / SQL / event payload)

**Findings**
- The whole app is client-side (`useChaosEngine`); there is no SQL and no server handler.
- Scenario `name` is echoed into logs and UI; treat it as an untrusted display string (React
  escapes text nodes).
- Chaos inputs (`service`, anomaly `type`, scenario steps) are attacker-controlled in the sense
  that a visitor can type anything, so they still need bounds.

**Hardening applied**
- Allow-list for service names and anomaly types (`src/lib/chaos-validation.ts`).
- Cap scenario name length and step count.
- Malformed payloads are rejected before they reach the simulation.

**If a server is added later:** apply the same allow-lists server-side too. Client-side validation
is a UX affordance, not a security boundary.

---

## 3. XSS

**Findings**
- Code search found **no** `dangerouslySetInnerHTML` in the app.
- Logs, scenario names, and service labels render as React text, so they get default escaping.
- Unused Markdown/MDX packages were removed so they cannot become a future XSS vector by accident.

---

## 4. Dependency / supply chain

### Cleanup (this pass)

Removed unused template packages (and their CVE surface):

- `next-auth`, `prisma`, `@prisma/client`
- `@mdxeditor/editor`, `react-syntax-highlighter`, `js-yaml` (transitive)
- `z-ai-web-dev-sdk`, `next-intl`, `zustand`, `zod` (unused), `@tanstack/*`, `@dnd-kit/*`, `cmdk`, `vaul`, `sonner`, `react-hook-form`, `react-markdown`, `react-day-picker`, `uuid`, and unused Radix/shadcn widgets

**Held (until 10 Oct 2026):** `sharp` 0.34.x (Next 16 image pipeline; no untrusted uploads). Lifted once Next 16.4.0 moved to sharp 0.35.x, so `sharp` is now `^0.35.5` and the hold is closed.

**Removed with the socket layer:** `socket.io` and `socket.io-client` are no longer dependencies,
so their CVE surface is gone from this repo.

### How to re-audit

```bash
bun install --frozen-lockfile
bun audit --production   # shipped dependency tree
bun audit                # includes dev / build toolchain
```

The repository is installed, tested, and built with Bun only (`bun.lock`). There is no
`package-lock.json`. Dependabot is configured with `package-ecosystem: "bun"` so it updates
`bun.lock` directly: Dependabot's `npm` ecosystem refuses Bun-managed repos (`cannot update
bun.lock`) and previously targeted a stale deleted `package-lock.json`. Run `bun audit` locally
for advisories on the Bun tree.

**Current audit status (2026-12-30):**
- Production (`bun audit --production`): **0 vulnerabilities**.
- Full tree (`bun audit`): **2 moderate** `minimatch` advisories (`GHSA-g3hv-75wg-m249`,
  `GHSA-c859-jr93-m5j4`) reachable only through `eslint > @eslint/eslintrc > minimatch` and
  `@typescript-eslint/typescript-estree` (which pins `minimatch@^10.2.2`, while the fix ships in
  `minimatch@11`). These run at lint/build time on local source paths, never in the deployed app.
  Accepted as build-time residual risk rather than forcing a breaking major override.
- 2026-12-30 remediation: bumped `eslint-config-next` to `16.5.3` (exact match with `next`),
  added targeted overrides `source-map-js@^1.2.2` and `cross-spawn@^7.1.2`, and ran `bun audit fix`
  for `semver` and `zod` (cleared 7 advisories including critical `cross-spawn` and high `zod`).
  Removed dead `tailwindcss-animate` and unloaded `tailwind.config.ts` (`tw-animate-css` already
  provides Tailwind v4 animation utilities).

---

## 5. Network exposure

**Current state:** none. There is no server in this repo, no listening port, and no proxy rule, so
the deploy has nothing to expose.

**Guidance if a control plane is added later**
- Read the allowed origin from `CORS_ORIGIN`; never default to `*` on a public host.
- Validate every socket payload against the §2 allow-lists.
- Operational rule: never expose the engine port to the internet without authentication and a
  locked `CORS_ORIGIN`.
- Vercel's serverless runtime cannot host a long-lived socket server. A persistent-process host is
  required.

---

## 6. Secrets & config hygiene

**Findings**
- `.gitignore` excludes `.env`, `.env*.local`, and logs.
- `.env.example` states that no environment variables are required and contains no credentials.
- Scenario inputs run through `parseScenarioSteps` and `sanitizeScenarioName` in `runScenario`
  (allow-listed services/anomaly types, max 12 steps, max 120 s per-step delay, control chars stripped).

---

## 7. Next.js / HTTP surface

| Endpoint | Auth | Notes |
|----------|------|--------|
| Dashboard `/` | None | Client-side simulation |

No `/api` routes ship with this app. The placeholder `GET /api` "Hello, world!" route was removed
in an earlier pass, and the `/socket.io/*` rewrite to `localhost:3030` was removed on 2026-09-16.

`next.config.ts` sets security headers for `/:path*` and keeps `ignoreBuildErrors` **off**.
Both `next.config.ts` and `vercel.json` emit `Content-Security-Policy`:

- Production policy: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.
- `'unsafe-eval'` is added to `script-src` in development only (React dev runtime requirement).
  `script-src` retains `'unsafe-inline'` because Next App Router streams inline RSC scripts and
  `next-themes` injects an inline boot script; the CSP string is built once in `src/lib/csp.ts`.
- `connect-src 'self'` blocks the browser from talking to external hosts (the simulation never
  calls `fetch`, WebSocket, or workers).
- `Cache-Control: public, max-age=31536000, immutable` applies to `/_next/static/*` in production
  builds only, so `next dev` caching is unaffected.
- `vercel.json` CSP equality with `src/lib/csp.ts` is asserted in `src/lib/csp.test.ts`.

---

## 8. Residual risk & acceptance

**Accepted for portfolio demo**
- No user authentication on the public site.
- Client-side chaos controls (they only affect the browser simulation).
- 2 moderate build-time `minimatch` advisories in dev-only eslint tooling (see §4).

**Not acceptable if a server is added later**
- Open socket mutations without auth.
- `CORS_ORIGIN=*` on a public host.

---

## 9. Follow-ups (ordered)

1. **Done:** SECURITY.md + allow-lists / payload guards + CORS env documentation.
2. **Done:** Dependency audit triage.
3. **Done:** Unit tests (`bun run test`).
4. **Done:** Drop unused deps; Prisma/NextAuth/z.ai template files; `ignoreBuildErrors: false`.
5. **Done:** GitHub Dependabot + Playwright e2e (dashboard render, Scenario Builder, inject, partition) on CI.
6. **Done (2026-09-16):** remove the `/socket.io/*` rewrite and the Socket.io badges; retarget the
   docs at the browser-only architecture this repo actually ships.
7. **Done (2026-12-30):** add CSP (`src/lib/csp.ts` shared between `next.config.ts` and
   `vercel.json`), production immutable static caching, deterministic initial latency samples
   (hydration parity), pure engine transitions with fixed per-incident heal thresholds, scenario
   validation + timer cleanup, `reactStrictMode: true`, `noImplicitAny`, and clean `eslint .` in CI.

---

## 10. How to re-test

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run typecheck
bun run test:e2e
bun run audit
```

## Repository visibility

This repository is **public** under the MIT license. Source disclosure is intentional and does
not grant access to any infrastructure: the public deployment is a static-capable client-side
simulation with no backend secrets, database, or server-side control plane.
