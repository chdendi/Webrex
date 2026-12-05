<h1 align="center">Webrex</h1>

<p align="center">
  <strong>You can't out-prompt what you can't see.</strong><br/>
  A hands-on curriculum for mastering Chrome DevTools as your primary sensory organ, and AI as your secondary brain.
</p>

<p align="center">
  <a href="https://webrex-lab.vercel.app">
    <img src="https://img.shields.io/badge/Live_Demo-webrex--lab.vercel.app-000000?style=flat&logo=vercel" alt="Live Demo">
  </a>
  <a href="https://github.com/chdendi/Webrex/actions/workflows/ci.yml">
    <img src="https://github.com/chdendi/Webrex/actions/workflows/ci.yml/badge.svg" alt="CI">
  </a>
  <a href="https://github.com/chdendi/Webrex/actions/workflows/lab-deploy.yml">
    <img src="https://github.com/chdendi/Webrex/actions/workflows/lab-deploy.yml/badge.svg" alt="Deploy Lab">
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License: MIT">
  </a>
</p>

<p align="center">
  <a href="https://webrex-lab.vercel.app"><strong>🌐 Try Webrex Live → webrex-lab.vercel.app</strong></a>
</p>

<!-- 📸 Add screenshots under docs/img/ and uncomment:
<p align="center">
  <img src="docs/img/lesson-workspace.png" alt="Webrex 3-column lesson workspace with live Lab iframe" width="820" />
</p>
<p align="center">
  <img src="docs/img/redaction-panel.png" alt="Client-side secret redaction before sending context to AI" width="760" />
</p>
-->

---

## How It Works

Webrex ships **50 interactive lessons** (`L0`–`L13`) that train you to inspect real browser behavior — DOM, Network, CORS, HTTP caching, CSP, cookies, SSE/WebSockets, Source Maps, HAR traces — and then collaborate with AI without losing context or leaking credentials.

Every lesson follows a four-step loop:

1. **Concept** — the smallest mental model that makes the browser behavior click.
2. **Practice** — inspect a real site or a purpose-built live endpoint on `@webrex/lab`.
3. **Verify** — submit observed values/snapshots or run live lab checks to prove understanding.
4. **Ask AI** — hand off structured, **redacted** debugging context using `@webrex/redact`.

---

## Architecture

```mermaid
flowchart LR
    USER["Learner Browser<br/>+ Chrome DevTools"]

    subgraph Web["@webrex/web · Vercel (Astro 5 + React 19 + Tailwind 4)"]
        UI["50 Structured Lessons<br/>(apps/web/src/data/lessons/*.json)"]
        REDACT["@webrex/redact<br/>Scrub Cookies / Bearer / JWT / PII"]
        SYNC["Local-First Progress + Auth Middleware<br/>(sanitizeNextPath + Supabase SSR)"]
    end

    subgraph Lab["@webrex/lab · Cloudflare Workers (Hono 4)"]
        MW["Security Middlewares<br/>Exact-Origin CORS · Bounded TTL/KV Sessions"]
        ENDPOINTS["Real Protocol Targets<br/>CORS · Cache · CSP · Cookies · SSE/WS · HAR"]
    end

    DB[("Supabase Postgres<br/>profiles · attempts · completions")]

    USER --> UI
    UI --> REDACT
    UI <--> ENDPOINTS
    ENDPOINTS --- MW
    SYNC <--> DB
```

### Engineering & Security Highlights

- **Local-First Progress Sync**: Guests can complete the full curriculum anonymously via `localStorage` and merge history seamlessly upon GitHub OAuth sign-in; transient Supabase outages gracefully degrade rather than breaking lesson pages.
- **Client-Side Secret Redaction (`@webrex/redact`)**: Dependency-free scanner detects and scrubs cookies, `Authorization` / `Bearer` tokens, emails, phone numbers, IPs, and internal hostnames before pasting HAR/logs into an AI prompt.
- **Hardened Edge & Auth Middlewares**:
  - `apps/web`: `sanitizeNextPath` enforces same-origin relative paths across middleware, `/login`, and `/api/auth/callback` (blocking open redirects, `javascript:` links, and `/login` redirect loops).
  - `apps/lab`: Strict origin allowlist (`ALLOWED_ORIGINS` + loopback + same-origin, zero wildcard fallback when `Origin` is absent), allowlisted verification path tracking with session ID validation, bounded TTL/LRU memory cap, and optional Cloudflare Workers KV (`WEBREX_SESSIONS`) persistence.
- **Unified Monorepo Tooling**: `pnpm` workspace + Biome + Lefthook pre-commit/pre-push hooks + Vitest across all 3 packages (`@webrex/redact`, `@webrex/web`, `@webrex/lab`) + automated CI, Cloudflare Workers deploy, and Supabase migrations.

---

## Workspace Layout

| Package | Stack | Role | Dev Port |
|---------|-------|------|----------|
| `@webrex/web` | Astro 5, React 19, Tailwind 4, Supabase SSR | Lesson UI, auth, local-first sync, progress APIs | `4321` |
| `@webrex/lab` | Cloudflare Workers, Hono 4 | Live protocol demo & verification endpoints | `8787` |
| `@webrex/redact` | Zero-dependency TypeScript | Sensitive-field detector & scrubber for AI prompts | — |

---

## Getting Started

**Requirements:** Node 22 (`.nvmrc`) and pnpm 10 (`.prototools` configures both automatically if you use [proto](https://moonrepo.dev/proto)).

```bash
pnpm install            # install all workspaces
pnpm dev                # run web (4321) + lab (8787) in parallel

# Verification
pnpm lint               # Biome lint
pnpm typecheck          # astro check + tsc --noEmit
pnpm test               # Vitest across redact, web, and lab
pnpm build              # build workspace outputs
```

**Production environment notes**:
- Set `PUBLIC_WEBREX_LAB_ORIGIN` on `@webrex/web` to the deployed `@webrex/lab` Worker origin so lesson `/demos/*` paths resolve publicly instead of `localhost`.
- Set `ALLOWED_ORIGINS` on `@webrex/lab` (`wrangler.toml` `[vars]`) for cross-origin production frontends, and optionally bind a `WEBREX_SESSIONS` KV namespace for cross-isolate verification state.

<details>
<summary><strong>Repository Conventions (click to expand)</strong></summary>

- **`*.local.md` is local-only**: Working notes and handoff drafts are git-ignored.
- **AI tooling state is git-ignored**: `.claude/`, `.codex/`, `.cursor/` stay local per machine.
- **No real secrets in git**: Any token-like strings in `apps/lab` are intentional public teaching fixtures (e.g., `jwt.io` example tokens). Real secrets belong in `.dev.vars` or Cloudflare/Vercel/Supabase project bindings.

</details>

## License

[MIT](./LICENSE) © 2026 chdendi
