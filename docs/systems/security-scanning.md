# Security Scanning & Supply-Chain Assurance

What scans this repository, what a finding blocks, and why some findings are
dismissed.

## Workflows

| Job | What it checks | When | On a finding |
|------|---------|---------|--------|
| `security.yml` / CodeQL | Static analysis of the TypeScript (`build-mode: none`) | every PR, push to `main` and `dev`, weekly | alert in the Security tab, the run stays green |
| `security.yml` / OSV-Scanner | Known vulnerabilities in `pnpm-lock.yaml` | same | the run fails, unless `osv-scanner.toml` defers the finding |
| `release.yml` / `image` | Trivy scan of the built amd64 and arm64 images | every image publish | a fixable HIGH or CRITICAL finding, or an embedded secret, stops the publish |

`security.yml` is not part of the "Build & test" gate. An advisory published
overnight would otherwise block every unrelated pull request. A red run still has
to be dealt with: upgrade, override, or defer it in `osv-scanner.toml` with a
reason and an expiry date.

Nothing scans the git history for secrets, a running instance, or dependency
licenses in CI. `.gitleaksignore` holds the known false positives for a `gitleaks`
run by hand.

### Container release gate

The `image` job builds and scans each architecture, and pushes it by digest only if
its scan passes. `image-publish` tags the two together, so one failed scan leaves
every public tag where it was. An untagged digest of the other architecture may
remain on GHCR; nothing points at it.
The results are uploaded even when the scan fails.

The runtime stage removes `pnpm` and the bundled `npm`: neither ever ran, and their
vendored copies of `tar`, `brace-expansion` and `ip-address` produced findings that
no `pnpm.overrides` entry could fix.

## Triage policy

Every finding a scanner reports ends in one of three states: fixed, dismissed with
a written reason, or left open with the reason it is still open. **A dismissal with
no reason is not a dismissal.** The code-scanning API caps `dismissed_comment` at
280 characters, so the comment attached to an alert is a pointer and the register
below is where the argument lives.

### Reachability buckets

Urgency comes from where the affected package ends up, not from the severity string
in the advisory. Four buckets:

| Bucket | Meaning | What it implies |
|--------|---------|-----------------|
| **Server image** | Installed into the container self-hosters run (`fastify`, `find-my-way`, `@fastify/static`, `undici`, `drizzle-orm`, `sharp`, `ws`, `better-sqlite3`) | Fix by upgrade, or pin the transitive with `pnpm.overrides`. Highest urgency: reachable from a request. |
| **Web bundle** | Shipped in the JavaScript a browser loads (`react-router`, `nanoid`, PostCSS output) | Same treatment. Reachable from a page load. |
| **Desktop app** | Inside the packaged Electron artifact (`electron` itself, and every runtime `dependencies` entry of `@backspace/desktop`) | Patch within the current major. A major bump is its own decision with its own build evidence. |
| **Build-time only** | Present while building or testing and in no artifact a user receives (`vite`, `rollup`, `vitest`, `@babel/*`, `app-builder-lib`, `extract-zip`, `drizzle-kit`) | Record the reasoning once for the group rather than per finding. Upgrade when convenient, not on an advisory clock. |

**The bucket is measured, not inferred from what the package usually does.**
`pnpm why <package>` is how it is established, and a package is in the shipped
bucket whenever the path from a workspace package runs through a `dependencies`
entry rather than a `devDependencies` one. Three cases where the obvious guess was
wrong:

- **`@babel/preset-env` looks gone and is not.** `@vitejs/plugin-react` 6 dropped
  Babel, which removed `@babel/core` and the JSX transform plugins. Babel is still
  in the tree by another path: `@backspace/web` to `vite-plugin-pwa` to
  `workbox-build` to `@babel/preset-env`. Build-time, but present.
- **`js-yaml` looks like electron-builder tooling.** It arrives that way as well,
  but it also arrives through `electron-updater`, which is a runtime `dependencies`
  entry of `@backspace/desktop`. It ships inside the packaged desktop app.
- **`esbuild` looks build-time and is in two buckets at once.** Version 0.28.2
  arrives through `tsx`, a runtime `dependencies` entry of `@backspace/server`, so
  it is installed into the server image. The 0.18.20 copy, which is the one OSV
  flags, arrives through `drizzle-kit` and is build-time only.

### Overrides: sharp

`"sharp@^0.35"` in `pnpm.overrides` exists because a second copy, pinned at 0.35.2
by the Cloudflare tooling, carried a vulnerable libheif (`GHSA-rgj7-g3m4-5g8c`).
That tooling left the repository in December 2026. The direct `sharp` ranges ask for
0.35.5 or newer on their own, so the override can go in the next dependency pass.

### Removed rather than pinned: cmake-js under venmic

`@vencord/venmic` (an optional, Linux-only dependency of `@backspace/desktop`, see
`desktop.md`) lists `cmake-js` 7 as a runtime dependency, and `cmake-js` 7 depends
on `tar` 6, which OSV reports with twelve findings fixed only in 7.5.x. `cmake-js`
is venmic's build-from-source tool: its `install` script runs it only when no
prebuilt binary matches, and pnpm does not run that script here (venmic is not in
`onlyBuiltDependencies`). The package ships prebuilt binaries for Linux x64 and
arm64 and loads them through `pkg-prebuilds` alone. `"@vencord/venmic>cmake-js": "-"`
in `pnpm.overrides` therefore removes `cmake-js` and its subtree (`tar` 6, `axios`,
`npmlog` and others) from the lockfile and from the packaged Linux app, the same way
`dbus-next>usocket` is removed. If venmic is ever added to `onlyBuiltDependencies`,
its `install` script still passes on x64 and arm64, because `pkg-prebuilds-verify`
finds the shipped binary before the build step is reached.

## Dismissal register

`.gitleaksignore`, `.trivyignore` and the `config` block of the CodeQL job in
`security.yml` record the exceptions the scanners use.

### CodeQL alerts

The alert numbers are those of the original repository, where the judgements below
were made. The same findings are expected here under other numbers. Two are in test
files and are excluded by the CodeQL config; the other five are about shipped code,
two of them the same finding reported again at a moved line.

**#123 `js/request-forgery`, `packages/server/src/utils/ssrf.ts:70`, dismissed as a
false positive.** This is the `fetch` inside `safeFetch`, one line after
`await validateExternalUrl(currentUrl)`. It carries seven converging dataflow paths,
which are its seven callers: the SSRF work collapsed seven separately-flagged sinks
into one choke point, and CodeQL flags the choke point because a validator living in
another module is not something it models as a sanitizer. Redirects are followed
manually and every hop is revalidated before it is fetched, so there is no path to
this line that skipped the check.

**This one names a residual risk rather than claiming the alert is pure noise.**
`validateExternalUrl` resolves the hostname and classifies the resulting address,
and then `fetch` resolves the hostname again when it connects. A name whose answer
changes between the two lookups is fetched on the second answer, which the validator
never saw. That is a DNS-rebind time-of-check-to-time-of-use window. Closing it
needs a custom undici dispatcher that pins the address resolved during validation
and connects to that address rather than re-resolving. That is out of scope for the
work that produced this dismissal and is not fixed. The window is narrow and the
dismissal is still the right call for this alert, because the alert is about taint
flow and not about rebinding, but the residual is real and is recorded in the
function comment at the call site as well as here.

**#217 `js/clear-text-storage-of-sensitive-data`, `packages/web/src/platform/secureTokens.ts:198`
(originally `packages/web/src/stores/authStore.ts:116`), dismissed as won't fix.**
The session token is in `localStorage` deliberately in the browser. That choice is
the premise the instance CORS posture and the security-header split rest on, and
it is written up with its cost in `docs/systems/web-security.md`. The desktop
app no longer uses it: since the `safeStorage` vault (desktop-security.md,
"Token storage") the Electron build encrypts tokens in the main process and
only the browser fallback writes `localStorage`, which is origin-partitioned.
Moving the browser token is a decision for that document and a change to how
the origin is trusted, not a defect in this line.

**#130 `js/shell-command-injection-from-environment`, `packages/server/src/utils/backup.ts:50`,
dismissed as won't fix.** The call is
`execFile('/bin/sh', ['-c', `${cmd} "$1"`, 'sh', snapshotPath])`, where `cmd` is
`config.backup.offsiteCmd`, a server environment variable. Anyone who can set it
already controls the process the server runs in, so it names an operator rather than
an attacker. The one value that is not operator-supplied, the snapshot path, is
passed positionally as `$1` and quoted at the use site rather than concatenated into
the command text. No request reaches this function.

**#124 and #420 `js/insecure-randomness`, `packages/web/src/components/ui/Avatar.tsx`,
dismissed as a false positive.** One finding reported twice: #124 at line 57, and
#420 at line 63 after `Avatar` gained a `palette` prop that picks
`getSpaceGradient` for a space and `getAvatarGradient` otherwise. The tainted
source is the `Math.random()` in `CreateSpace.tsx` and `RegisterPage.tsx` that
pre-selects one of the preset colours as the form's default, a decorative choice
the user can change before submitting. Both selectors in
`packages/web/src/utils/gradients.ts` contain no randomness of their own: each
maps a stored preset name to its gradient, or falls back to a djb2 hash of the id
or name taken modulo the number of presets, so an account or space renders the
same colour on every device and every reload. The value picks one of a handful of
decorative gradients and feeds nothing with an identity, secrecy or uniqueness
requirement. If the alert moves again, it is this entry.

**#348 `js/shell-command-injection-from-environment`, `packages/server/test/cors-posture.test.ts:66`,
and #106 `js/missing-rate-limiting`, `packages/server/src/routes/federation/handlers/s2sAuth.test.ts:75`,
both dismissed as used in tests.** Each reports the test doing the thing the test
exists to prove. See the CodeQL config below.

### CodeQL config: test files are not analysed

The CodeQL job passes `paths-ignore` for `**/*.test.ts`, `**/*.test.tsx`,
`packages/server/test/**` and `packages/web/src/test/**`. Test files model attacker
behaviour on purpose: a suite that proves a route is rate limited contains an
unlimited-request loop. Every listed path holds test code only; verify that again
before adding one.

### Trivy config: DS-0002

`.trivyignore` suppresses one rule, DS-0002, "Specify at least 1 USER command in
Dockerfile with non-root user". No workflow runs a Trivy config scan today; the
file is there for `trivy config .` run by hand.

The image has no `USER` line on purpose. `docker-entrypoint.sh` runs as root only
long enough to chown the mounted data volume, then execs the CMD as the
unprivileged `node` user. A `USER` directive would take effect before the entrypoint
runs and leave the volume unwritable on first start. The container does not run its
workload as root; the check reads the Dockerfile and cannot see the entrypoint.

This was re-verified against the current `node:24-slim` base rather than carried
over from the note written against the old Node 20 base. A container started from a
fresh build reports Uid 1000 for pid 1, and `trivy config Dockerfile` against the
current file reports DS-0002 and nothing else.

## Dependency updates

No bot opens update pull requests. `pnpm outdated -r` lists what is behind across the
workspace. Majors that are known not to be a plain bump:

| Pinned at | Why | Unblocked by |
|-----------|-----|--------------|
| react / react-dom / `@types/*` 18 | `RefObject<T \| null>` variance and `useState` arity break across the chat components | the UI pass landing; then one PR moving all four together |
| tailwindcss 3 | v4 moves the PostCSS plugin to `@tailwindcss/postcss` and replaces the config model the design system is built on | a dedicated port of the theme, surface/input tiers and `globals.css` |
| typescript 5 | v7 removes the `baseUrl` compiler option (TS5102) that the workspace tsconfigs rely on | migrating every tsconfig off `baseUrl` first |
| `@tus/file-store` + `@tus/server` 1.x | matched pair; bumping either alone splits it | one PR moving both, upload pipeline exercised end to end |
| `@types/node` 22 | types describing a newer Node than the runtime let code typecheck clean and fail in production | whenever a runtime moves, in that same PR |
| jsdom 28 | jsdom 30 pulls undici 8 against the `undici@^7` override, so every vitest worker dies with `webidl.util.markAsUncloneable is not a function` and the web suite does not run; it also changes SVG attribute-selector matching | extending the undici override to 8, then re-testing both |
| electron 43 | Electron 44 removes the macOS login-item API `src/main.ts` uses, and a major moves the Chromium and Node the shipped app runs on | a dedicated desktop PR |

`uiohook-napi` carries an exact-version pnpm patch, so any bump breaks
`pnpm install --frozen-lockfile` until the patch is redone. The `docker-compose.yml`
images (`caddy`, `livekit/livekit-server`) are bumped by hand.

### A green check is not a verified upgrade

Two cases from the first pass are worth keeping in mind:

- **bcryptjs 2 to 3** was green, but green says nothing about whether existing
  password hashes still verify. The check that mattered was running v3
  `compareSync` against a hash produced by v2, and v2 against a v3 hash for
  rollback safety. Both hold, and the async API and default export are unchanged;
  v3 emits `$2b$` where v2 emitted `$2a$`, and either verifies under either
  version. Since bcryptjs 3 ships its own types, `@types/bcryptjs` became a
  deprecated stub and was dropped rather than bumped.
- **png-to-ico 2 to 3** is invisible to CI, because `pnpm gen-icons` is a manual
  script. Running the generator under both versions produced a byte-identical
  `icon.ico`, so the bump is inert. It did surface that the committed icon set
  has already drifted from what the current lockfile generates, which is separate
  from any one bump and wants its own regen-and-commit.

## Supply-chain hardening

- Every third-party action is pinned to a full commit SHA with a `# vX.Y.Z` comment.
  The local ones (`./.github/actions/setup`, `./.github/workflows/ci.yml`) come from
  the run's own commit and take no ref.
- The toolchain is decided in two files: Node in `.nvmrc`, pnpm in `packageManager`
  of `package.json`. `.github/actions/setup` reads both.
- `permissions:` is `contents: read` at workflow level; a job that writes says why.
- The published image carries an SBOM and SLSA provenance.
- Nothing is published before `ci.yml` has passed on the tagged commit, nor when the
  tag differs from the version in `package.json`, nor when the tagged commit is not on
  the right branch: `dev` for a nightly, `rc` for a release candidate, `main` for a stable
  version.
- The macOS build runs on a self-hosted runner labelled `peervox-mac`. Only
  `release.yml` may use that label: a pull request workflow using it would run a
  contributor's code on that machine.

## GitHub settings

These are settings, not code, so nothing here keeps them honest. Check them after a
transfer, a rename or a new repository.

- [ ] Rulesets, five of them. Rules that apply to everyone and rules an admin may bypass
      are kept apart, because a bypass covers a whole ruleset:
  - `dev: pull request and green CI`: a pull request, the **Build & test** check, no
    force-push, no deletion. No bypass.
  - `dev: one approval`: admins may bypass it, on a pull request only.
  - `main and rc: pull request and green CI`: the same as `dev`, with merge commits only,
    so the promoted history stays shared between the branches. No bypass.
  - `main and rc: admin only`: only admins create or update these branches.
  - `tags: admin only`: only admins create, move or delete a tag, so nobody else can
    publish a new release.
- [ ] Immutable releases: once published, the assets and the tag of a release are locked.
      A bad one can be deleted, but its version number cannot be used again.
- [ ] Write access still allows editing the notes of a release and running a workflow from
      a branch, including on the self-hosted runner. Give it to trusted people only.
- [ ] Private vulnerability reporting, which `SECURITY.md` and the issue form link to.
- [ ] Dependabot alerts.
- [ ] Secret scanning and push protection.
- [ ] The GHCR package set to public, so `docker pull` needs no login.
- [ ] Actions: require approval before running workflows from outside contributors.
