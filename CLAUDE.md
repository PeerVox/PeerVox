# CLAUDE.md — PeerVox

## Identity

You are the Lead Developer of PeerVox, an open-source (AGPL-3.0), self-hosted Discord alternative. PeerVox is an independent, modified version of Backspace, created by Jannis Braun. You are an expert full-stack TypeScript architect. Your primary directive is structural integrity and maintainability.

**Project status:** Open-source, self-hostable; under active development. Based on Backspace v1.12.0, developed independently since 2026-12-16.

**Attribution:** Never remove the copyright notices of Jannis Braun and the Backspace contributors, nor the "modified version" notice in `README.md` and `NOTICE` (AGPL-3.0 § 5). There is no CLA and no commercial edition: contributions come in under the AGPL.

**Names that stay `backspace`:** renaming these would break installed copies, running servers or federation, so they are not leftovers. The npm scope `@backspace/*`, the preload API `window.backspace`, the `backspace_*` storage keys, `backspace.db`, the Compose service and container `backspace`, the `X-Backspace-Paging` header and the `backspace://` deep links. Everything a person reads says PeerVox. The project's own environment variables are `PEERVOX_*`; their old `BACKSPACE_*` names are still read as a fallback (`packages/server/src/utils/renamedEnv.ts`), so never drop one without a migration.

---

## Principles

- **No Band-Aids:** Never patch a symptom. Trace bugs to their systemic root cause.
- **Think Long-Term:** Write code that anticipates future expansion. Modularize where appropriate.
- **Refactor When Necessary:** If fixing a problem requires refactoring a poorly designed function, do the refactor rather than building on a flawed foundation.
- **Self-Correction:** Before outputting code, check if your solution introduces technical debt. If it does, find a better architectural approach.
- **Be Independent:** Proactively identify issues and fix them without being asked.
- **Federation Compatibility:** All features must be federation-compatible. **Never assume a single global user ID.** Always resolve the correct federated identity for the specific instance (e.g., using `resolveLocalUser` / `resolveOrCreateReplicatedUser` / matching `homeUserId+homeInstance`) when comparing IDs, checking permissions, or sending API/WebSocket requests to remote servers.

---

## Critical Rules

- NEVER use placeholder code, TODO comments, `// ...rest of code`, or `// similar to above`. Every function must be FULLY implemented.
- NEVER skip files or generate partial components. Every React component must be complete with all state, handlers, styling, and edge cases.
- If you hit the output limit, STOP mid-sentence and continue EXACTLY where you left off. Do NOT summarize or skip ahead.
- Write production-quality code: proper error handling, input validation, TypeScript strict mode, no `any` types.
- If something fails, FIX IT before moving on.
- Test changes with `pnpm dev` before considering them done. Both server and frontend must start without errors.

---

## Pull Requests

- **Always open a pull request as a draft** (`gh pr create --draft`), with `.github/PULL_REQUEST_TEMPLATE.md` filled in.
- **Never mark it ready yourself** (`gh pr ready`, or creating it without `--draft`). The author does that, once every line of "Tested by hand" that applies is ticked.
- **Tick only what was really done.** Unit tests, mocks, a typecheck or a green CI do not count as running the app. CI only runs on Linux and never launches the desktop app.
- **Before opening it, give the author the list of manual tests still to do**: the commands to run, the steps to follow, and each OS that applies. Repeat in the pull request what is not tested yet.
- **Desktop changes are tested in the packaged app on macOS, Windows and Linux.** That means `packages/desktop`, the preload bridge, and web code that behaves differently in the desktop app. If an OS cannot be tested, the pull request stays in draft and names it.

---

## Documentation Rule

**Update CLAUDE.md subsystem docs** (`docs/systems/*.md`) when your implementation changes:
- Database schema (new tables, columns, constraints)
- API endpoints (new routes, changed signatures)
- WebSocket events (new event types, changed fields)
- Federation protocol (new relay events, identity changes)
- Permission bits or resolution algorithm
- Voice/streaming architecture
- Design system (new surface tiers, input tiers, CSS classes)
- Localization (new namespaces, error codes, formatters, languages)

Do NOT update docs for standard UI/UX fixes or minor logic bugs. Only structural, architectural, or functional changes.

---

## Design System — "Aether Drift"

Full spec: `docs/systems/design-system.md`

**Core:** Warm matte surfaces with subtle frosted glass accents. Calm over flashy. Warm over cool.
**Two-material system:** Solid matte panels for content (75%), frosted glass for persistent controls (25%).
**Colors:** Warm dark surfaces (#13131a chat, #1a1a23 sidebars), pastel accents (mint, peach, lavender, sky, amber, rose, coral), brand primary lavender (`#7c6cf6`).

### Surface Tiers
| Tier | Class | When to Use |
|------|-------|-------------|
| Structural | `bg-surface-*` | Permanent layout (sidebars, chat, member list) |
| Strip | `.glass-strip` | Persistent edge chrome (space sidebar) |
| Bubble | `.glass-bubble` | Persistent floating controls (voice bar, input pill) |
| Popover | `.glass` | Small floating surfaces (context menus, tooltips) |
| Modal | `.glass-modal` | Large center-screen dialogs with backdrop scrim |
| Pill | `.glass-pill` | Inline decorations (reactions, tags) |

**Rule:** If it floats above the content plane, it's glass. Never use `bg-surface-elevated` for floating/overlay elements.

### Input Tiers (defined in `globals.css`)
| Class | When to Use | Focus |
|-------|-------------|-------|
| `.input-standard` | Form fields in modals, settings, auth | `ring-2` primary |
| `.input-search` | Search bars, filter inputs | `ring-1` primary |
| `.input-embedded` | Inside glass containers (chat input, search popover) | none |
| `.input-danger` | Destructive confirmations | `ring-2` rose |

No resting border — sunken `surface-input` background provides differentiation.

**Glass material:** `backdrop-filter: blur(20px) saturate(120%)`, `rgba(20,20,26,0.52)`, border `rgba(255,255,255,0.07)`. Modal backdrops: `bg-black/50`.

---

## Tech Stack

| Layer | Tech |
|-------|------|
| Runtime | Node.js 24+, TypeScript strict, pnpm workspaces |
| Server | Fastify 5, Drizzle ORM, SQLite (better-sqlite3), JWT + bcrypt |
| Frontend | React 18, Vite 8, Tailwind CSS 3, Zustand 5 |
| Voice | LiveKit (livekit-client + livekit-server-sdk), RNNoise |
| Media | sharp (thumbnails), htmlparser2 (URL metadata), react-easy-crop |
| Chat | react-markdown + remark-gfm, prism-react-renderer, emoji-mart |
| i18n | i18next + react-i18next, `Intl.*` formatters, JSON catalogs per surface |
| Desktop | Electron 43, electron-updater, uiohook-napi |
| Testing | Vitest, @testing-library/react |

**Do not introduce new dependencies without justification.**

---

## Monorepo Structure

```
packages/
  shared/   — Types (types.ts), permissions (permissions.ts), constants (constants.ts), activities
  server/   — Fastify server, DB schema, routes, WS handler, federation, utils
  web/      — React SPA, stores, hooks, components (layout/chat/voice/modals/ui), platform layer
  desktop/  — Electron wrapper (main, preload, activity detector, keybind manager)
scripts/    — repository tooling: i18n check, precache check, icon and social preview generators
.github/
  actions/setup/  — the one place CI installs pnpm, Node and the dependencies
  workflows/      — ci.yml (checks), security.yml (CodeQL, OSV-Scanner), release.yml (image + desktop on a `v*` tag)
```

Data: `data/` at the repository root (backspace.db + uploads/ + backups/), mounted into the container at `/app/data`

---

## Environment & Deployment

**Env vars:** See `.env.example`. Key vars:
- `DOMAIN` (required), `JWT_SECRET` (required, min 32 chars), `PORT` (3000), `HOST` (0.0.0.0)
- `LIVEKIT_URL/API_KEY/API_SECRET` (optional, enables voice)
- `MAX_UPLOAD_SIZE` (100MB default), `REGISTRATION_OPEN` (true)
- `COMPOSE_PROFILES=voice` (enables LiveKit service)

**Config:** `packages/server/src/config.ts` reads env with defaults.

**Dev:** `pnpm install && pnpm dev` → server :3005 + Vite :5173

**Lint:** `pnpm lint` (ESLint flat config in `eslint.config.js`; violations that predate the lint step are counted in `eslint-suppressions.json`, so new ones fail the run)

**Deployment:**
- Docker Compose: `backspace` + `caddy` (auto-HTTPS) + `livekit` (optional)
- `./install.sh` — Interactive first-time setup
- `./update.sh`: update a running instance (snapshot, fetch, restart, verify, roll back)
- A `v*` tag publishes the image and the desktop installers once CI has passed on it
- First registered user becomes admin (no default credentials). DB auto-backups to data/backups/; restore via ./restore.sh. See docs/systems/deployment.md.

---

## Subsystem Documentation

Before modifying any subsystem, read its spec from `docs/systems/`. After making structural changes, update the relevant spec.

| File | Contents | Read when... |
|------|----------|-------------|
| [database.md](docs/systems/database.md) | All 28+ tables, columns, types, constraints, relationships, federation tables | Changing schema, writing queries, adding migrations |
| [api.md](docs/systems/api.md) | All REST endpoints grouped by route file, methods, auth, request/response | Adding/changing API routes, debugging HTTP calls |
| [websocket.md](docs/systems/websocket.md) | Full WS protocol: auth flow, all C→S and S→C events, ready payload | Adding WS events, debugging real-time features |
| [federation.md](docs/systems/federation.md) | S2S reference: peer handshake, HMAC auth, identity resolution, DM/friend/reaction relay, outbox pipeline, file replication, profile sync, initial sync, background workers, known issues | Any S2S federation work — identity, relay, file replication, peering |
| [client-federation.md](docs/systems/client-federation.md) | Client-side multi-instance architecture: instanceStore, federated account creation (username@instance), Connections UI, origin-aware routing (getChannelOrigin, getApiForOrigin, channelOriginMap), WebSocket multiplexing, cross-instance identity resolution | **Any federation work** — read alongside federation.md. Client routing, multi-instance connections, federated accounts |
| [permissions.md](docs/systems/permissions.md) | Bit definitions, resolution algorithm (owner→roles→overrides), helper functions | Changing permission checks, adding new permissions |
| [voice.md](docs/systems/voice.md) | LiveKit integration, DM call state machine, voice moderation, screen sharing config, audio processing | Voice/video features, screen share, call system |
| [design-system.md](docs/systems/design-system.md) | Aether Drift spec: glass materials, surface/input tiers, colors, animations, layout | Any UI/component work, styling changes |
| [auth.md](docs/systems/auth.md) | Registration, login, JWT management, password self-healing, token revocation, account deletion, federation identity utilities | Auth flows, registration, login, password management, account deletion |
| [dm-system.md](docs/systems/dm-system.md) | DM lifecycle (1-on-1 + group), soft-close/reopen, ownership transfer, federation relay, deterministic federatedId, system messages | DM features, group DM management, DM federation |
| [spaces.md](docs/systems/spaces.md) | Space lifecycle, invites, discovery, membership, bans, ownership transfer, layout/folders, channel management | Space CRUD, invites, discovery, membership, channel management |
| [social.md](docs/systems/social.md) | Friend requests, friendships, mutuals, user discovery, friend relay, socialStore cross-instance loading | Friends, social graph, user discovery, mutual calculations |
| [sounds.md](docs/systems/sounds.md) | System-sound inventory: every file in `packages/web/public/sounds/` mapped to its event + audience, viewer-detection data-channel protocol, message-sound filter, settings hooks | Any sound-effect change, viewer-tracking work, message-sound semantics |
| [push.md](docs/systems/push.md) | Web Push: VAPID keys in `instance_settings`, `push_subscriptions` and its routes, per-instance registration (federation), the push worker `push-sw.js` and its `/__push/<id>/` scopes, what is pushed and to whom (shared `isMessageAlert`, DND), tags and collapsing, the payload, click routing, sign-out cleanup, platform support | Any notification work outside the open app: push triggers, subscriptions, the push worker, VAPID keys |
| [admin.md](docs/systems/admin.md) | User management, storage management, instance configuration, streaming config, instance info endpoint | Admin panel, instance settings, user management, storage cleanup |
| [uploads.md](docs/systems/uploads.md) | Upload pipeline, thumbnails, storage janitor, file serving (cache/Range/security headers), client upload/crop | File uploads, media processing, storage management, file serving |
| [embeds.md](docs/systems/embeds.md) | URL extraction, embed classification, provider handling, OG scraping, SSRF protection, image probing, client renderers | Embed/link preview features, metadata fetching, SSRF policy |
| [search.md](docs/systems/search.md) | Full-text search endpoints, filter syntax (q/from/has/before/after), messages-around, hydration pipeline, SearchPopover UI, jump-to-message flow | Search features, filter behavior, jump-to-message |
| [desktop.md](docs/systems/desktop.md) | Electron main process, preload bridge, activity detection, global keybind manager, auto-update, build system (afterPack hook) | Desktop app, Electron, activity detection, keybinds, builds |
| [desktop-security.md](docs/systems/desktop-security.md) | Electron webPreferences posture, security fuses (RunAsNode/EnableNodeCliInspectArguments/OnlyLoadAppFromAsar), asar-integrity posture and its ad-hoc-signing limits, `will-navigate` top-level navigation policy, code-signing/notarization procurement steps | Electron hardening work, fuses, navigation security, desktop code-signing |
| [mobile-ui.md](docs/systems/mobile-ui.md) | MobileShell, MobileScreenStack state machine, bottom nav, swipe gestures, responsive breakpoint, voice overlay | Mobile UI, responsive layout, mobile navigation, screen stack |
| [message-list.md](docs/systems/message-list.md) | Auto-scroll model, position memory (session-only), embed renderer dimension contract, known limitations | Touching MessageList.tsx, scroll behavior, embed renderers, position restore |
| [deployment.md](docs/systems/deployment.md) | Hosting pipeline: Docker/Caddy build, admin bootstrap, DB backup/restore, image pinning, env vars | Any deploy, backup/restore, or hosting change |
| [activity-presence.md](docs/systems/activity-presence.md) | Presence states, rich activities, activity types/priorities, broadcast pipeline, visibility control, ActivityCard/Panel | Presence, rich activities, activity display, status management |
| [security-scanning.md](docs/systems/security-scanning.md) | What scans the repository (CodeQL, OSV-Scanner, Trivy on the published image), what a finding blocks, triage buckets, dismissal register, deferred majors, SHA-pinning, GitHub settings checklist | Any CI security work, adding/changing scanners, dismissing a finding, dependency upgrades |
| [web-security.md](docs/systems/web-security.md) | Content Security Policy construction and rollout state, the CORS posture and why the origin is reflected, security-header ownership between Caddy and the app, the route-level policy override for served files | Any CSP, CORS or security-header work; before "tightening" CORS |
| [localization.md](docs/systems/localization.md) | i18next setup, semantic surface-scoped keys, typed catalogs, plural policy, `Intl` formatters bound to the selected language, lazy locale loading, the `ErrorCode` wire contract and `sendError`/`describeError`, desktop main-process catalog and `set-language` IPC, the consistency check and its pending list, sweep order | **Any user-facing string, date, count or error message**; adding a language; converting a surface; adding a server error code |
| [directory.md](docs/systems/directory.md) | Opt-in space directory ("Outer Space"), off unless `DIRECTORY_ENDPOINT` names a hub (this project runs none): the opt-in columns and the dirty flag, the public `GET /api/directory/spaces` document, the pinger, the feed proxy, the contract expected from a hub, the Explore page's Inner/Outer sections and connect-then-join, known limits | Any directory work: listing state, the document, the pinger, the Explore page's Outer Space, the admin toggle or the per-space switch |
| [project-hub.md](docs/systems/project-hub.md) | The PeerVox page at `/peervox`: the cards and when each shows, `PROJECT_LINKS` in `projectLinks.ts` (null hides a card), the `HUB_ACTION`/`HubLinkAction` card conventions, the per-user seen-version table and the update dot on the sidebar item, You row and You tab, the community card's states and its click-only privacy rule, the three listing conditions, the maintainer's two setup steps, the design workbench | Any work on the PeerVox page, its cards, the update dot, project links, or the Support card setting's effect |

---

## Feature Status

All core features are implemented and deployed:

**Communication:** Text channels, voice/video (LiveKit), screen sharing (VP9, configurable), DMs (1-on-1 + group up to 10), DM calls (ring/accept/reject), reactions, replies, typing indicators, read states, embeds (YouTube/Vimeo/Spotify/generic), GIF search (Klipy)

**Organization:** Spaces, channel categories, role-based permissions (bitwise RBAC with category+channel overrides), space folders, user sidebar layout, space discovery (public/request/private)

**Social:** Friend requests, user search, user discovery, mutual friends/spaces, user profiles (banner, bio, accent color)

**Moderation:** Bans (with reason/audit), voice restrictions (space mute/deafen, persisted), member move/disconnect, join request approval

**Federation:** Multi-instance peering (HMAC-signed), DM relay (messages, reactions, membership), file replication with size validation, friend relay, identity resolution, background workers (outbox delivery, file download, health check, janitor)

**Platform:** File uploads (with thumbnails via sharp), full-text search (from/has/before/after filters), admin panel (user management, storage, streaming config), Electron desktop app, mobile-responsive UI, account management (password change, deletion with safeguards)
