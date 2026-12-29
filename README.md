# 🔥 Chaos Simulator

Real-time chaos engineering dashboard with self-healing microservices, animated SVG topology, particle effects, scenario builder, and live telemetry.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-black?logo=vercel)](https://chaos-simulation.vercel.app/)
[![CI](https://github.com/devtechedge/chaos-simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/devtechedge/chaos-simulator/actions/workflows/ci.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-1.x-fbf0df?logo=bun)](https://bun.sh/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06b6d4?logo=tailwindcss)](https://tailwindcss.com/)
[![Framer Motion](https://img.shields.io/badge/Framer%20Motion-12-black)](https://www.framer.com/motion/)
[![Recharts](https://img.shields.io/badge/Recharts-2-orange)](https://recharts.org/)
[![License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

---

## Live Demo

**https://chaos-simulation.vercel.app**

> **Status:** The live site is a full **client-side simulation** (no backend, no paid host). Chaos injection, self-healing, scenarios, latency charts, and the event stream all run in the browser. This repo ships the dashboard only: there is no Socket.io server, no `/api` routes and no Vercel rewrite to a local engine, so the deploy is a pure static-capable Next.js app.

This is the **only** public repo for the project.

---

## Screenshots

### Dashboard Overview
![Dashboard with live topology, latency chart and toast notifications](docs/screenshots/01-dashboard-overview.png)

### Chaos Scenario Builder
![Multi-step Scenario Builder with presets](docs/screenshots/02-scenario-builder.png)

### Live Controls & Event Stream
![Disaster controls, targeted injection and live event stream](docs/screenshots/03-controls-and-stream.png)

### Anomaly Timeline
![Filterable anomaly history with recovery times](docs/screenshots/04-anomaly-timeline.png)

---

## Features

- **3 mock microservices** (Auth, Payment, Inventory) with live health, latency, and request volume
- **Automated chaos injector** - 500 errors, latency spikes, and service crashes every 30 s
- **Self-healing recovery** - services restore themselves within 8–15 seconds
- **Animated SVG topology** with particle data flow and health-based pulse rings
- **Canvas particle bursts + synthesized sound** on every critical event
- **Multi-step Scenario Builder** with presets (Black Friday, Cascading Failure, etc.)
- **Real-time latency chart** (60 s window) and filterable anomaly timeline
- **Manual injection controls** and a network-partition button

---

## Tech Stack

| Layer        | Technology |
|--------------|------------|
| Frontend     | Next.js 16, React 19, TypeScript, Tailwind 4, shadcn/ui |
| Animation    | Framer Motion 12, Canvas particles |
| Charts       | Recharts |
| Runtime mode | Client-side simulation; no backend and no socket server |
| Security     | Content-Security-Policy, HSTS, COOP, `X-Frame-Options`, immutable static caching |
| CI           | GitHub Actions - ESLint, unit, `tsc`, Playwright (`ubuntu-24.04`, Node 22) |
| Package mgr  | Bun (`bun.lock` only) |

---

## Architecture

Everything runs in the browser via `useChaosEngine`. There is no server
process, no socket layer and no paid backend, so Vercel serves the app
without any long-lived runtime.

```
┌────────────────────────────────────────┐
│ Next.js dashboard                      │
│   └── useChaosEngine (client sim)      │
│         ├── 3 mock services + healing  │
│         ├── chaos injector / scenarios │
│         └── latency chart + log stream │
└────────────────────────────────────────┘
```

Adding a real control plane later means standing up a separate process and
pointing the client at it. Vercel's serverless runtime cannot host one, so
that work belongs on a host with a persistent process, not in this repo.

---

## Quality

| Check | How |
|-------|-----|
| Lint | `eslint .` with Next 16 core-web-vitals + TypeScript rules (React Compiler rules enforced) |
| Unit tests | 35 unit tests: validation, simulation transitions, healing, deterministic initial latency, presets, CSP contract |
| Types | `ignoreBuildErrors: false`, `strict` + `noImplicitAny` - `bun run typecheck` |
| E2E | Playwright (4 Chromium smokes): dashboard, Scenario Builder, 500 inject, partition |
| CI | [GitHub Actions](https://github.com/devtechedge/chaos-simulator/actions) on code pushes to `main` (`paths-ignore` skips docs-only pushes) |
| Supply chain | `bun audit --production` 0 vulnerabilities; Dependabot weekly (**patch/minor only** - do not merge majors blindly) |

Engine state transitions are pure helpers in `src/lib/chaos-sim.ts` wired into `useChaosEngine`: no side effects inside React state updaters, fixed per-incident heal thresholds (8-15 s), scenario step validation and timer cleanup, and deterministic initial sparkline samples so server HTML and client hydration match.

```bash
bun install --frozen-lockfile
bun run lint
bun run test
bun run typecheck
bunx playwright install chromium
bun run test:e2e
bun run audit
```

`E2E_PORT` overrides the default Playwright port (`3000`) and `webServer` never reuses an already-running server on that port.

---

## Security

Portfolio demo: **no user login** on the public site. The browser simulation is the whole product, so it holds no secrets, accepts no cross-user traffic, and mutates nothing outside the visitor's own tab.

Injection inputs are still untrusted: scenario names and anomaly types pass through the allow-lists and length caps in `src/lib/chaos-validation.ts` before they reach the simulation.

HTTP security headers include a Content-Security-Policy (`default-src 'self'`, no external scripts or sockets, `'unsafe-eval'` in development only, `object-src 'none'`, `frame-ancestors 'none'`), HSTS, COOP, and immutable caching on production `/_next/static` assets.

Details: **[SECURITY.md](SECURITY.md)**.

---

## Quick Start (demo - same as Vercel)

```bash
bun install
bun run dev
```

Open **http://localhost:3000**.

---


## License

MIT License. See [LICENSE](LICENSE).
