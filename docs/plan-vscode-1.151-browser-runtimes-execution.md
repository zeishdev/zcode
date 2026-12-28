# Execution plan: VS Code 1.151.1 upgrade, unkernel browser runtime, and free Cloudflare connect-own-server

| Field | Value |
| --- | --- |
| **Status** | Planning complete; lightweight POCs complete; **docs-only — no code, pin, or deploy changes made** |
| **Last updated** | 2026-12-26 |
| **Parent plan** | [`docs/plan-vscode-1.151-browser-runtimes.md`](./plan-vscode-1.151-browser-runtimes.md) |
| **Tracker** | [`PLAN.md`](../PLAN.md) §4.8; change log §10 |
| **VS Code target** | `1.151.1` · `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d` |
| **Upstream toolchain** | Node `24.22.3` · pnpm `12.26.0` (inside `vendor/vscode` only) |
| **unkernel pin (POC)** | `0.3.0-261211-8c60aa6` |
| **Hosting rule** | **Cloudflare only, free infrastructure only.** No Workers Paid, Cloudflare Containers, R2 asset proxy, or other clouds. Connect-own-server only for remote. |
| **Runtime rule** | Pinned Node LTS + npm **baked into the ZCode image**; Python 3 and Go installed on demand to OPFS. No first-run Node download. |
| **Wisp rule** | Optional on the user's own connected machine (via the ZCode connector or a user-supplied self-hosted URL). **No shared Cloudflare Workers Wisp.** |
| **License rule** | unkernel code may live in a nested directory of this public repo with its own license, or in a separate repo. License/attribution is **not** a review gate. |

This is the execution companion to the parent plan. It records what was actually
measured, what is still unproven, and task briefs that an external agent can pick
up without reconstructing the research. **Do not dispatch implementation work
until the owner lifts the docs-only phase.**

---

## 0. How to run this plan

### 0.1 Lanes and dependency graph

```text
UPGRADE (serial, one owner):
  UP1 toolchain/prep ─┬─► UP2 pin bump + patches ─► UP3 build/staging scripts
                      └───────────────────────────────┘
  UP3 ─► UP4 heavy CI rebuild + owned e2e ─► UP5 split bundle + fail-closed deploy

BROWSER RUNTIME (WB):
  WB9 image + browser feasibility spike ─► WB10 core provider ─┬─► WB11 PTY
                                                               ├─► WB12 OPFS mount/data disk ─► WB13 net + Python/Go ─► WB14 UX/tests/docs
  WB16 repo open/hardening (git-proxy part can start early; handoff e2e waits WB12–13)
  WB15 full-REH-in-browser spike (time-boxed, optional, never blocks MVP)

REMOTE / SANDBOX (SB):
  SB1 control-plane spec + Docker Runtime ─► SB2 auth routes ─► SB3 REH image/sync (also needs UP2) ─► SB4 gateway attach ─► SB5 lifecycle ─► SB7 docs/CI
  SB9 free connector transport spike ─────────────────────────────► SB10 one-click UX/e2e (also needs SB2/SB4)
  SB6 microVM runtime (only gate for untrusted multi-tenant; not needed for trusted self-host MVP)
```

### 0.2 Dispatch waves

| Wave | Dispatch in parallel | Entry condition | Exit gate |
| --- | --- | --- | --- |
| **0 (first)** | **UP1 → UP2** (same agent, sequential); **WB9** spike/image; **SB9** transport spike | Owner lifts docs-only | UP1/UP2 merged; WB9 has measured image + browser matrix or explicit blockers; SB9 has free-tier architecture spike result |
| **1** | UP3; WB10; SB1 → SB2; WB16 git-proxy hardening | UP1+UP2 merged (WB10 also needs WB9 asset/API decision; SB2 needs SB1 spec) | Build scripts adapted and CI dry-run passes; WB10 boots/runs Node offline; SB2 route tests pass; proxy SSRF tests pass |
| **2** | UP4; WB11; WB12; SB3 → SB4 | UP3 done; WB10 done; UP2+SB2 done | UP4 all owned e2e green; PTY and OPFS round-trip pass; SB3/SB4 attach e2e green |
| **3** | UP5; WB13; WB16 handoff/e2e; SB5; SB7; SB10 | UP4 done; WB12/WB9 done; SB9 + SB4 done | Owned split web deploys fail-closed under 25 MiB; Python/Go install + persistence pass; repo→runtime e2e passes; lifecycle/runbook/one-click e2e pass |
| **4** | WB14; SB6; WB15 (anytime after WB9) | WB10–WB13 + WB16 done; SB1/SB5 done | Runtime UX/tests/docs done; microVM only if multi-tenant needed; WB15 memo filed |

**Suggested first dispatch after owner approval:** one upgrade agent starts UP1
then UP2; one spike agent runs WB9; one spike agent runs SB9. Do not mix feature
work into the UP2 bump commit/PR.

### 0.3 Task-card contract

Every package below uses the same fields: Goal, Depends, Touch, Steps, Gate,
Rollback, Guardrails. A package is done only when:

1. The acceptance commands/evidence are recorded in the commit or PR.
2. The gate passes with no silent skip (e2e must not fall back to dogfood web).
3. Docs/tracker notes are updated (package status, `PLAN.md` §10 changelog).
4. No secret appears in URLs, logs, fixtures, or committed files.
5. Existing unrelated working-tree changes are preserved; never `git clean` or
   reset another owner's files.

### 0.4 Global guardrails

- **Cloudflare free only.** Do not deploy Workers Paid, Durable Object paid
  features, Cloudflare Containers, R2 asset proxying, or any non-Cloudflare
  compute. If a free quota blocks a design, fail closed and report it.
- **No silent downgrade.** Never swap an owned/approved artifact for
  `vscode-web@1.91.1` or another older bundle at deploy time.
- **No URL secrets.** Cookies only: host-only same-origin cookies, HttpOnly;
  no connection tokens, PATs, or enrollment secrets in query strings.
- **Track separation.** `vendor/vscode` uses exact Node `24.22.3` + pnpm
  `12.26.0`; the monorepo root keeps its own `pnpm@11.11.0`/Node setup.
- **No first-run Node.** ZCode's unkernel image must work offline for
  `node --version` and simple Node execution.
- **No shared Wisp.** Wisp is optional and only runs on the user's machine or a
  user-supplied self-hosted URL. `OQ18` remains open for the Wisp UX.
- **Prefer extensions/wrappers** over VS Code core patches. Any quilt patch must
  be minimal, documented in `patches/series`, and pass `quilt push -a`.
- **Heavy builds belong in CI.** This machine had only **9.5 GiB free** during
  POCs; full `vendor/vscode` packaging needs tens of GiB.

---

## 1. Completed lightweight POC ledger (2026-12-25/26)

POC scripts/artifacts live outside the repo in the session temp directory and
are **not committed** (docs-only phase). The commands below reproduce the
measurements. Local environment: macOS arm64 (`darwin`), Node `v24.22.3`, npm
`11.19.1`, headless Google Chrome `159.0.8154.113`, **9.5 GiB free disk**.

### 1.1 Summary table

| # | POC | Key measured result | Implication / gate |
| --- | --- | --- | --- |
| P1 | Toolchain + pnpm isolation | `pnpm@12.26.0` unpacked **4,948,817 B**; `npx pnpm@12.26.0 --version` prints **11.11.0 from repo root** but **12.26.0** from `vendor/vscode` cwd (or with `NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS=false`) | UP1 must provision/assert pnpm from `vendor/vscode` cwd or an explicit isolated binary; do not trust a root-cwd version call |
| P2 | Upstream 1.151.1 build layout | `.nvmrc` **24.22.3**; `packageManager` **pnpm@12.26.0**; `pnpm-lock.yaml`; web output parent is `vendor/vscode-web`; REH output parent is `vendor/vscode-reh-<platform>-<arch>`; tasks include `esbuild-vscode-web`, `esbuild-vscode-web-min`, `vscode-web-ci`, `vscode-web-min-ci`, `vscode-web`, `vscode-web-min` | UP3 must use pnpm/gulp tasks and add `vendor/` output candidates; `compile-build-without-mangling` is gone |
| P3 | unkernel direct Node kernel | package tarball **6,588,404 B**, unpacked **18,361,346 B / 23 files**; `checkSupport()` ok (2 ms); kernel boot **42 ms**; RSS **28.2 → 120.2 MiB**; `arrayBuffers` **4.3 MiB** | Confirms aarch64 Linux 7.3.8+ works under Node 24; no browser UI proven here |
| P4 | Alpine direct + worker browser | Alpine EROFS **4,046,848 B**; direct boot **48 ms**; browser worker boot **198 ms** (base) / **205 ms** (Alpine), total Chrome run **1.8–2.2 s**; `crossOriginIsolated=true`, SAB + JSPI true; Chrome report `cpus=2`, `transport=shared` | COOP `same-origin` + COEP `credentialless` + same-origin assets work in Chrome 159 headless. Firefox 153+/Safari 27+ still unverified |
| P5 | Baked Node/npm packages | `apk add --no-cache nodejs npm` (after enabling community) **3,520 ms**; Node **v24.24.0**, npm **11.12.1**; `/usr/bin/node` **49,169,792 B**; rootfs **78.1 MiB in 33 packages**; `/usr/lib/node_modules` **10.7 MiB** | Alpine packages work in the guest; actual image EROFS build/offline boot and <25 MiB asset gate remain WB9 work. Upstream `/usr/lib/kw/bin/node` shim downloads v26.15.1 (~67.7 MB) — rejected |
| P6 | On-demand Python/Go | Python: `apk add python3` **2,145 ms**, **51.4 MiB in 36 packages**, Python **3.14.11**; Go: enable community + `apk add go` **6,588 ms**, Go **1.26.12**, `/usr/lib/go` **187.0M**, rootfs **347.5 MiB** | WB13 must configure/include the community repo for Go and mirror both repos; installs must persist in the data disk |
| P7 | Wisp local loopback | `@mercuryworkshop/wisp-js@0.5.4` tarball **405,755 B**, unpacked **1,638,067 B**; CLI listening **133 ms**, WS open **137 ms**, RSS **63.9 MiB** | Only loopback startup/WS-open proven. No tunnel/TLS/auth/Cloudflare test; only eligible on user-connected machine or self-hosted URL |
| P8 | Static asset 25 MiB boundary | `find -size +26214400c` accepts **26,214,400 B** and flags **26,214,401 B**; Cloudflare hard cap is 25 MiB = 26,214,400 B inclusive; final deploy check exists but fallback branch bypasses it | UP5 gate: fail if any file >26,214,400 B; target max **≤20 MiB**; remove fallback path entirely |
| P9 | Current deploy audit (source) | `scripts/deploy-cloudflare.sh` stages npm `vscode-web@1.91.1` when owned tree exceeds limit (lines ~172–200); the final `find` size check then validates the downgraded tree; `fetch-vscode-web.sh` also defaults to 1.91.1 | UP5 must make production fail closed on the owned tree and stop automatic dogfood fetches |

### 1.2 P1 — toolchain and pnpm trap (reproduce)

```bash
node -v   # v24.22.3
npm -v    # 11.19.1 (local POC; not a pin)
npm view pnpm@12.26.0 version dist.tarball dist.unpackedSize --json
# -> version 12.26.0, unpackedSize 4948817,
#    tarball https://registry.npmjs.org/pnpm/-/pnpm-12.26.0.tgz

npx -y pnpm@12.26.0 --version
# from repo root -> 11.11.0 (root packageManager: pnpm@11.11.0 hijacks it)
(cd vendor/vscode && npx -y pnpm@12.26.0 --version)
# -> 12.26.0 (current vendor/vscode has no packageManager; 1.151.1 adds pnpm@12.26.0)
NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS=false npx -y pnpm@12.26.0 --version
# -> 12.26.0

bash scripts/build-web.sh --check
bash scripts/build-server.sh --check
# both exit 0 with Node-major-only warnings; disk warning (~9.5 GiB free)
```

**Conclusion:** do not resolve pnpm from the repo root without disabling
package-manager management or pointing at an explicit isolated binary. Assert
the version with `cwd=vendor/vscode` as part of UP1/UP3/CI.

### 1.3 P2 — upstream 1.151.1 source inspection

Verified from tag `1.151.1` (`5333c1dd678257d8b3d71cbd683e0923ad2d3d0d`):

- `package.json`: `packageManager: pnpm@12.26.0`; `pnpm-lock.yaml` present, no
  `package-lock.json`; preinstall requires exact Node/pnpm; build `gulp` runs
  through Node with type stripping.
- `build/gulpfile.vscode.web.ts` defines
  `esbuild-vscode-web`, `esbuild-vscode-web-min`, `vscode-web-ci`,
  `vscode-web-min-ci`, `vscode-web`, `vscode-web-min`; web package task consumes
  `getFlatProductionDependencies(WEB_FOLDER)` and emits to
  `path.join(BUILD_ROOT, 'vscode-web')` where `BUILD_ROOT` is the parent of the
  repo root. For a submodule at `vendor/vscode`, that is **`vendor/vscode-web`**.
- `build/gulpfile.reh.ts` defines `node-<platform>-<arch>` and
  `vscode-reh-<platform>-<arch>` / `-ci` / `-min` / `-min-ci`, output under
  `vendor/vscode-reh-<platform>-<arch>`.
- `build/gulpfile.compile.ts` is gone; `compile-build-without-mangling` is dead.
- `remote/web/package.json` includes `@vscode/diff 0.0.2-176`, xterm v6 beta
  packages, `vscode-oniguruma`, etc.
- `build/next/bundle.ts` options are `bundle: true`, `format: 'esm'`,
  `platform: 'neutral'|'node'`, `packages: 'external'`, sourcemaps, no
  `splitting` at present.

Representative checks:

```bash
curl -fsSL https://raw.githubusercontent.com/microsoft/vscode/1.151.1/package.json \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);console.log(p.packageManager,p.engines)})'
curl -fsSL https://raw.githubusercontent.com/microsoft/vscode/1.151.1/build/gulpfile.vscode.web.ts \
  | grep -nE 'esbuild-vscode-web|vscode-web.*-ci|BUILD_ROOT|destinationFolderName'
```

No heavy build was run: disk is ~9.5 GiB free; full packaging needs tens of GiB.

### 1.4 P3/P4 — unkernel direct and browser measurements

Package pin used for POCs: `unkernel@0.3.0-261211-8c60aa6`
(`https://registry.npmjs.org/unkernel/-/unkernel-0.3.0-261211-8c60aa6.tgz`).

- Tarball **6,588,404 B**; unpacked **18,361,346 B / 23 files**; no runtime npm
  dependencies; `engines.node >= 24.20`; license `MIT AND GPL-2.0-only`.
- Largest files: `dist/unkernel.wasm` 13,346,400 B; `kwvk-naga.wasm` 1,478,369 B;
  `virgl.wasm` 490,165 B; `dist/web.mjs` 518,984 B; `_chunks/core.mjs`
  1,108,248 B.
- Direct Node (`poc-node-base.mjs`): `checkSupport` **2 ms** (wasm, bigint, jspi,
  memory64 all true), boot **42 ms**, stop **1 ms**, RSS **28.2 → 120.2 MiB**,
  arrayBuffers **4.3 MiB**, `uname` → `Linux unkernel 7.3.8+ ... aarch64`.
- Alpine direct (`poc-node-alpine.mjs`, cached image): image **4,046,848 B**; boot
  **48 ms**, RSS **28.2 → 121.4 MiB**; first `uname -a` **162 ms**; `cat
  /etc/os-release` **4 ms** → Alpine **3.24.4**; default PATH resolves `node` and
  `npm` to `/usr/lib/kw/bin/{node,npm}` (upstream download shims).
- Browser (`poc-chrome-cdp.mjs`, Chrome 159 headless via CDP; local HTTP with
  `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Embedder-Policy: credentialless`,
  `Cross-Origin-Resource-Policy: same-origin`, and Range support):
  - `crossOriginIsolated: true`; `SharedArrayBuffer` is `function`;
    `WebAssembly.Suspending` and `WebAssembly.promising` are functions;
    `checkSupport().ok === true` in **6–10 ms**.
  - Worker base kernel (`worker: true, cpus: 2`): boot **198 ms**, total headless
    Chrome run **2,187 ms**, stats `cpus=2`, transport `shared`.
  - Worker Alpine (`worker: true, cpus: 2`, same-origin EROFS with Range): boot
    **205 ms**, total headless run **1,786 ms**, `os-release` Alpine 3.24.4,
    `uname` SMP aarch64. Earlier runs showed boot 150–267 ms / total 0.8–2.2 s,
    so record ranges rather than one number.
- Initial network fetch of Alpine EROFS was measured earlier at **1,565 ms**
  (4,046,848 B); cached fetch was ~1 ms.
- **Browser coverage gap:** only Chrome 159 tested. Firefox 153+ and Safari 27+
  must be tested in WB9; do not claim support until measured.

### 1.5 P5/P6 — image packages and on-demand installs

Metadata verified from Alpine 3.24 aarch64 indexes:

| Package | Repo | Version | Compressed `S` | Installed `I` |
| --- | --- | --- | ---: | ---: |
| `nodejs` | main | `24.24.0-r0` (LTS) | 17,999,336 B | 49,169,792 B |
| `nodejs-libs` | main | `24.24.0-r0` | 18,197,637 B | 50,087,224 B |
| `npm` | community | `11.12.1-r0` | 2,306,232 B | 7,871,070 B |
| `go` | community | `1.26.12-r0` | 51,852,799 B | 181,855,112 B |

Measured in the ephemeral Alpine 3.24.4 guest via `createKernel({ distro, net:
directBackend() })`:

- **Upstream Node shim (rejected):** `node --version` took **12,595 ms**,
  downloaded `node-v26.15.1-linux-arm64-musl.tar.gz` (**67,745,051 B**) from
  `unofficial-builds.nodejs.org` into `~/.local/share/node/v26.15.1`, and
  symlinked into `~/.local/bin`. Do not ship this behavior.
- **Alpine Node + npm:** append
  `https://dl-cdn.alpinelinux.org/alpine/v3.24/community` to
  `/etc/apk/repositories`, then `apk add --no-cache nodejs npm`:
  **3,520 ms**, 15 installed packages, **`OK: 78.1 MiB in 33 packages`**;
  `command -v node` → `/usr/bin/node` (49,169,792 B); `node --version` →
  `v24.24.0`; `npm --version` → `11.12.1`; `/usr/lib/node_modules` 10.7 MiB.
  `/usr/lib/kw/bin/node -> ../shim` still exists but is shadowed by `/usr/bin`
  in this test. This was **not** a rebuilt EROFS image and was **not** offline.
- **Python on demand:** `sudo apk add --no-cache python3` **2,145 ms**;
  **51.4 MiB in 36 packages**; `Python 3.14.11`.
- **Go on demand:** default Alpine repos list only `main`, so `apk add go` fails
  in **479 ms** (`no such package`). After adding the `community` repo line,
  `apk add --no-cache go` succeeded in **6,588 ms**; `go version` →
  `go1.26.12 linux/arm64`; `/usr/lib/go` **187.0M**; rootfs **347.5 MiB in 33
  packages**; `apk info -s go` → **173 MiB**.
- Official `nodejs.org` arm64 tarball is glibc (`node-v24.22.3-linux-arm64.tar.xz`
  = 30,991,864 B), not a musl fit. The unofficial musl tarball is ~67.7 MB.
  Alpine's signed package set is the appropriate base for the image.
- **Important unresolved size gate:** `nodejs` + `nodejs-libs` + `npm` package
  downloads alone are ~38.5 MB compressed before base/dependencies. A single
  EROFS image may exceed Cloudflare's 26,214,400 B per-file cap. WB9 must measure
  the built image and split/chunk assets (or reduce the image) if so. Do not ship
  a >25 MiB asset or fall back to a download at first run.

### 1.6 P7 — Wisp local loopback

- Package: `@mercuryworkshop/wisp-js@0.5.4` (license `LGPL-3.0-or-later`);
  tarball 405,755 B; unpacked install **1,638,067 B** / ~2.8 MiB directory.
- Command used:

```bash
node node_modules/@mercuryworkshop/wisp-js/src/bin/server_cli.mjs \
  --host 127.0.0.1 --port 45871 --logging NONE
# measured: listening 133 ms, WS open 137 ms, RSS 63.9 MiB
```

Only local loopback startup and WebSocket open were measured. No upstream TCP
tunnel, auth/TLS, browser Wisp client, quota, or Cloudflare deployment was
tested. Product policy remains: **Wisp optional on the user's connected machine
or user-supplied self-hosted URL; never a shared Workers relay**.

### 1.7 P8/P9 — static asset limit and deploy fallback audit

- Cloudflare static-asset hard cap is **25 MiB per file inclusive =
  26,214,400 B**. A shell test confirmed `find -size +26214400c` lets exactly
  26,214,400 B through and flags 26,214,401 B. Use the hard gate
  `> 26,214,400 B fails`; build target every file **≤ 20 MiB** for headroom.
- Audit of current code (read-only): `scripts/deploy-cloudflare.sh` has
  `MAX_FILE_BYTES=$((25 * 1024 * 1024))` and a final check, but its
  `DOGFOOD_VERSION="${VSCODE_WEB_NPM_VERSION:-1.91.1}"` branch stages npm
  `vscode-web@1.91.1` when the owned tree fails the limit or is absent (lines
  ~172–200). `scripts/fetch-vscode-web.sh` also defaults to 1.91.1 and is called
  automatically by dev/e2e paths. UP5 must remove the silent fallback.

### 1.8 Not proven yet (do not overclaim)

- No full VS Code `1.151.1` build: no owned `dist/vscode-web` or REH artifact,
  no `UP4` e2e run. Local disk is insufficient; use heavy CI.
- No actual `zcode-alpine-node` EROFS image built/reproduced, no built-image
  size/hash, no offline boot of the rebuilt image. Package installs above were
  in an ephemeral guest data disk.
- No Firefox/Safari JSPI/COEP matrix; no `fetchRoutes` mirror or Wisp tunnel
  end-to-end; no Cloudflare Worker/DO connector or live quota measurements.
- No Docker/microVM/REH attach test for `SB*`.
- `OQ18` (whether Alpine-mirror installs are enough for Python/Go MVP and Wisp
  UX) remains open. WB13 MVP must not block on Wisp.

---

## 2. Upgrade lane (`UP1–UP5`)

### UP1 — Toolchain prep: exact Node 24.22.3 + isolated pnpm 12.26.0

- **Goal:** Make local scripts and heavy CI use exact Node `24.22.3` and pnpm
  `12.26.0` for `vendor/vscode` without changing the monorepo root's pnpm/Node.
- **Depends:** none.
- **Touch:** `scripts/build-web.sh`, `scripts/build-server.sh`,
  `.github/workflows/ci.yml`, `docs/building-vscode.md`, maybe
  `scripts/dev.sh` comments.
- **Steps:**
  1. Add a shared version helper that reads expected Node from
     `vendor/vscode/.nvmrc` (or explicit pin) and pnpm from
     `vendor/vscode/package.json#packageManager`; `--check` must fail/warn
     clearly on mismatch, not just compare Node major. Before UP2 `.nvmrc` is
     still 24.18.0; after UP2 it is 24.22.3. The check should follow the pinned
     files so this wave ends checking exact **24.22.3** / **12.26.0**.
  2. Resolve pnpm through an explicit isolated binary/path or assert
     `pnpm --version` with `cwd=vendor/vscode`; document the root-cwd trap and
     `NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS=false`.
  3. Update heavy CI jobs (`vscode-reh-build`, `vscode-web-build`, R6 e2e, patch
     check if it invokes upstream tools) to provision Node `24.22.3` with
     `actions/setup-node` and an isolated pnpm `12.26.0`; do not rely on the
     root `pnpm/action-setup` version for upstream installs.
  4. Keep root `packageManager`/lockfile unchanged.
- **Gate:** After UP2, with Node 24.22.3 + pnpm 12.26.0 provisioned, both
  `--check` commands exit 0 and print exact versions; a simulated wrong Node
  minor or wrong pnpm makes them fail with an actionable message. Workflow logs
  show the pinned versions in heavy jobs.
- **Rollback:** Revert script/CI-only changes; pin remains untouched until UP2.
- **Guardrails:** No root dependency/lockfile churn; no feature edits.

### UP2 — Bump submodule `1.129.0` → `1.151.1`; drop obsolete patch 0002

- **Goal:** Move `vendor/vscode` to stable `1.151.1` and leave a minimal,
  cleanly applicable patch set.
- **Depends:** UP1 (recommended; can be prepared concurrently).
- **Touch:** git submodule `vendor/vscode`, `patches/series`,
  `patches/0001-*`, `patches/0002-*`, `patches/0003-*`,
  `scripts/add-vscode-submodule.sh`, `docs/vscode-pin.md`, maybe `PLAN.md`
  pin references.
- **Steps:**
  1. Verify tag `1.151.1` resolves to
     `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d`; update the submodule in a
     dedicated branch/commit.
  2. Drop `0002-build-reh-use-compile-without-mangling.patch` (target task gone).
  3. Revalidate `0001` against upstream; delete it if upstream fixed the type
     issue, otherwise rebase minimally.
  4. Rebase `0003` or, preferably, move walkthrough/branding behavior into the
     existing `zcode-welcome` extension/wrapper; update `patches/series`.
  5. Update pin docs and `scripts/add-vscode-submodule.sh` default SHA/tag only
     after the submodule commit is actual.
- **Gate:** `git submodule status` shows `5333c1dd...` at `vendor/vscode`;
  `quilt push -a` is clean in a clean checkout; `patches/series` lists only
  justified patches; pin docs match; `git diff --check` passes.
- **Rollback:** Revert submodule pointer + patch/docs changes together; no
  feature commits in the same PR.
- **Guardrails:** Do not commit upstream `node_modules`, build outputs, or
  unrelated submodule dirt; no heavy build locally; no pin change outside UP2.

### UP3 — Adapt build scripts + web node_modules staging to pnpm/refactored gulp

- **Goal:** `build-web.sh` and `build-server.sh` install/build/package on
  1.151.1 with pnpm and current gulp tasks; stage runtime deps from packaged
  output.
- **Depends:** UP1, UP2.
- **Touch:** `scripts/build-web.sh`, `scripts/build-server.sh`,
  `scripts/stage-vscode-web-node-modules.sh`, `docs/building-vscode.md`,
  `docs/m0d-owned-web-spike.md` (notes only), maybe `scripts/dev.sh`.
- **Steps:**
  1. Replace `npm ci/install` and `npm run gulp` with pinned pnpm equivalents
     (`pnpm install --frozen-lockfile` and `pnpm run gulp ...`, from
     `vendor/vscode` with the isolated pnpm 12.26.0 binary). Remove npm fallback.
  2. Remove dead `compile-build-without-mangling` code paths and warnings in
     both scripts; select real tasks after listing tasks on 1.151.1
     (`vscode-web-ci` → `vscode-web-min-ci` as appropriate;
     `vscode-reh-${platform}-${arch}`/`-ci`).
  3. Locate outputs at parent-of-submodule paths: add
     `${ROOT}/vendor/vscode-web` and verify
     `${ROOT}/vendor/vscode-reh-${platform}-${arch}` handling; keep layout
     normalization and `.zcode-vscode-web.json` marker (`source: owned`,
     commit SHA, strategy, entry).
  4. Rewrite `stage-vscode-web-node-modules.sh` to obtain runtime packages from
     the packaged web output / pnpm store layout (or the packaged flat
     dependency list), not by scanning `vendor/vscode/node_modules` heuristically.
     Verify `vscode-oniguruma`, `@vscode/diff`, xterm v6 packages, and
     `@vscode/*` runtime modules are present where the workbench expects them.
  5. Update `--check`, `--spike`, help text, and error messages to reference
     1.151.1 tasks and exact toolchain.
- **Gate:** On a heavy CI runner with exact toolchain, `build-web.sh --package`
  produces `dist/vscode-web` with marker `source=owned`, commit `5333c1dd...`,
  and all expected runtime modules; `build-server.sh` produces a runnable REH
  `dist/server` layout. No dead gulp task names remain. Syntax highlighting smoke
  (grammar/WASM loaded) passes in the browser e2e.
- **Rollback:** Revert script changes; generated outputs are untracked/artifacts.
- **Guardrails:** Heavy build only in CI; no package lock changes in the
  monorepo; do not reintroduce npm or silent 1.91 fallback.

### UP4 — Heavy CI rebuild + owned e2e on 1.151.1

- **Goal:** Prove 1.151.1 works with the real owned web and REH artifacts through
  existing gates.
- **Depends:** UP3.
- **Touch:** `.github/workflows/ci.yml`, `scripts/e2e-playwright.sh`,
  `scripts/e2e-reh-terminal.sh` (artifact staging only if required), docs with
  build instructions; targeted regression fixes if a gate exposes one.
- **Steps:**
  1. Update heavy jobs `vscode-web-build`, `vscode-reh-build`, and
     `vscode-reh-e2e` to use the UP1 toolchain and UP3 scripts, with disk-free
     step and artifact upload/download.
  2. Make the browser/e2e jobs use the **owned `dist/vscode-web` 1.151.1
     artifact** produced by the heavy build (download/stage it), not the 1.91
     dogfood fetch fallback.
  3. Run gates in order: `pnpm test`; `pnpm e2e:playwright`;
     `ZCODE_E2E_REH_STRICT=1 pnpm e2e:reh`;
     `ZCODE_E2E_REH_PTY_REQUIRED=1` (R6); inspect no skips/fallbacks.
  4. Fix only regressions attributable to the bump; keep feature work out.
- **Gate:** All four gates green on owned 1.151.1 artifacts, with Playwright/R6
  reports attached to CI; markers show `source=owned` and commit `5333c1dd...`.
- **Rollback:** Revert the upgrade PR (or pin bump) rather than disabling gates;
  restore previous pin only if 1.151.1 cannot pass.
- **Guardrails:** Never skip e2e or silently fetch 1.91 to make green; no paid CI
  resources beyond existing runners.

### UP5 — Split owned web bundle under 25 MiB; fail-closed deploy; remove 1.91 fallback

- **Goal:** Production serves owned 1.151.1 web assets from Cloudflare Static
  Assets with **every file ≤ 26,214,400 B** (target ≤ 20 MiB), and deploy fails
  loudly instead of downgrading.
- **Depends:** UP4 (owned build artifact + marker).
- **Touch:** `scripts/build-web.sh`, optional minimal patch under `patches/` +
  `patches/series` if splitting requires build changes, `scripts/deploy-cloudflare.sh`,
  `scripts/fetch-vscode-web.sh`, `scripts/dev.sh`,
  `scripts/e2e-playwright.sh`, `scripts/e2e-reh-terminal.sh`,
  `.github/workflows/ci.yml`, `apps/workbench/scripts/build.mjs` (if loader
  manifest changes), `deploy/cloudflare/README.md`, `docs/vscode-web.md`,
  `docs/hosting-production.md`, `PLAN.md`.
- **Steps:**
  1. Measure every file in the owned 1.151.1 web package from UP4. First test
     upstream minified packaging (`vscode-web-min-ci`/`vscode-web-min`) on heavy
     CI as an input; record the max-file table. The owner-chosen architecture is
     split/chunked output below the limit. If upstream already emits multiple
     runtime files all below the limit, record that evidence; if one runtime
     file exceeds 26,214,400 B, implement real chunking (enable esbuild
     `splitting`/chunk output, or a loader-level chunk scheme as a last resort)
     with a minimal documented patch/build wrapper, update the workbench
     loader/manifest, and prove chunk loading in browser e2e. Do not silently
     replace the split requirement with a plain single-file minified bundle
     without owner sign-off.
  2. Add a single reusable size/ownership check: owned marker present,
     `source=owned`, expected commit, and every file passes the hard cap
     (`find ... -size +26214400c` must be empty; harden logic for exact bytes
     and symlinks); target max ≤20 MiB and print the largest files.
  3. Remove `DOGFOOD_VERSION`, the npm tarball fetch, and both fallback branches
     from `scripts/deploy-cloudflare.sh`; make missing/oversized/wrong-marker
     owned assets a hard failure before any `wrangler pages deploy`, including
     trees supplied via `ZCODE_CF_VSCODE_WEB_DIR`. Do not use R2 or any proxy
     fallback.
  4. Retire automatic dogfood: either delete `scripts/fetch-vscode-web.sh` and
     its package script, or keep an explicit dev-only command guarded by a
     flag that refuses CI/production and prints a loud `DOGFOOD` banner. Remove
     auto-invocation from `dev.sh`/e2e scripts; CI e2e uses the owned artifact.
  5. Update deployment/hosting docs: owned 1.151.1 split outputs, size gate,
     fail-closed behavior, COOP/COEP headers, `/git-proxy` same-origin routing,
     and how to verify the served bundle; record no R2 fallback.
- **Gate:** Local script checks pass/fail correctly on synthetic boundary files
  (26,214,400 accepted, 26,214,401 rejected, missing/wrong marker rejected).
  Heavy CI owned web artifact passes size/ownership gate. Manual deploy to the
  Cloudflare free Pages project succeeds and serves the owned split 1.151.1
  bundle with COOP/COEP headers; `fetch-vscode-web.sh`/`vscode-web@1.91.1` is
  never invoked by deploy or CI.
- **Rollback:** Roll back to the previous Cloudflare deployment of an owned web
  artifact or disable the deploy; never restore the 1.91 fallback. Deploy failure
  must leave previous deployment intact.
- **Guardrails:** No R2 proxy, no Workers Paid, no compression proxy, no change
  to the 25 MiB platform limit; preserve same-origin CSP/COOP/COEP; do not
  publish unverified chunks.

---

## 3. Browser runtime lane (`WB9–WB16`)

### WB9 — ZCode image pipeline + browser feasibility spike

- **Goal:** Produce a reproducible `zcode-alpine-node` image with pinned Node LTS
  + npm baked in, prove COI/worker/COEP boot on the supported browser matrix, and
  record asset sizes/hashes within Cloudflare file limits.
- **Depends:** none (POCs done; first-wave spike).
- **Touch:** new build pipeline (suggested `scripts/unkernel/` or
  `tools/unkernel/`), asset manifest (hashes/sizes/ABI), nested unkernel
  location if vendored (suggested `third_party/unkernel/` with its own license;
  separate repo is also allowed), `docs/unkernel-runtime.md`,
  `docs/spikes/wb9-unkernel.md`.
- **Steps:**
  1. Pin `unkernel@0.3.0-261211-8c60aa6`; record its license/version/ABI and
     package hash.
  2. Build Alpine 3.24.4 aarch64 rootfs from the image pipeline with
     `main` + `community` repositories configured. Install exact
     `nodejs=24.24.0-r0`, `nodejs-libs=24.24.0-r0`, `npm=11.12.1-r0` (or record
     a justified alternate pin); remove/override `/usr/lib/kw/bin/{node,npm}`
     shims so `command -v node` is `/usr/bin/node` and no first-run download is
     possible.
  3. Build the immutable EROFS/image asset; verify offline (`net` disabled):
     `node --version` → v24.24.0, `npm --version` → 11.12.1, run a simple JS
     file, boot time/RSS. Measure built image size and SHA-256. If any served
     file exceeds 26,214,400 B, split/chunk it below the limit (or reduce image)
     and verify loader/Range behavior; otherwise fail the gate.
  4. Serve kernel + image + chunks **same-origin**, content-hashed, immutable,
     with Range support. No unrelated CDN.
  5. Browser matrix: run `checkSupport()` before heavy fetch; test Chrome 159+
     (COOP `same-origin`, COEP `credentialless`, `worker: true`, `cpus: 2`, SMP/
     shared transport). Attempt Firefox 153+ and Safari 27+; if unavailable in
     the agent environment, record exact unverified status and don't claim it.
  6. Write POC measurements and architecture notes into docs; include exact
     commands and image manifest.
- **Gate:** Offline rebuilt image boots in worker with 2 CPUs in Chrome; Node/npm
  versions and JS run pass without network; full image/chunk manifest has every
  file within the size cap; browser matrix recorded; reproducible build command
  documented. If any item fails, write a no-go/blocker note instead of claiming
  the gate.
- **Rollback:** Keep assets/manifest unpublished and feature behind a flag; no
  change to existing Pyodide/WebContainer fallbacks.
- **Guardrails:** No first-run Node download; no paid/other cloud asset host; no
  shared Wisp; license is recorded, not a review gate; do not modify VS Code pin.

### WB10 — `zcode-runtime-unkernel` core provider

- **Goal:** Add a supported execution backend that boots unkernel lazily and runs
  Node code/files offline in the browser.
- **Depends:** WB9 image + browser-spike decision; can scaffold after WB9
  manifest is defined.
- **Touch:** new `extensions/zcode-runtime-unkernel/{package.json,tsconfig.json,src/extension.ts,src/provider.ts,src/bridge.ts,src/worker.ts}`;
  `apps/workbench/scripts/build.mjs`; deploy builtin-extension staging if shipped
  to Pages; `extensions/zcode-runtime-core` only if a truly shared type is
  needed; docs.
- **Steps:**
  1. Implement `ExecutionBackend` from `zcode-runtime-core` (`register`, `run`,
     `startSession?`, `dispose`), with `id: 'unkernel'`, languages for Node/JS,
     `requiresRemote: false`, `requiresNetwork: false`.
  2. Add a page-side bridge/worker (typed postMessage/BroadcastChannel protocol
     following existing `wc-bridge` patterns; the extension host has no DOM).
     Feature-detect via `checkSupport()`; never fetch heavy assets when support
     is missing.
  3. On lazy first Run/Terminal, load pinned manifest assets, verify hashes,
     create worker kernel (default memory 1024 MiB unless tuned), keep one VM
     per workspace, expose status/stop/restart.
  4. Run File: execute Node scripts via `vm.exec`/streamed output with
     timeout/cancel, exit code, stdout/stderr, clean temp files; show clear
     diagnostics when unsupported.
  5. Add settings (memory, CPUs, autoStart), fallback to existing
     Pyodide/WebContainer/remote when unkernel cannot start; never break editor.
  6. Add runtime extension to builtin staging and workbench build list.
- **Gate:** Unit tests for bridge/protocol/errors; browser e2e: supported Chrome
  boots, `node --version` works with network disabled, Run File executes a JS
  script, output streams and dispose stops VM; unsupported browser shows
  actionable message and other runtimes still work.
- **Rollback:** Disable/remove the extension from builtin list or feature flag
  default off; existing runtimes remain.
- **Guardrails:** No secrets mounted into guest; redact logs; one VM per
  workspace; lazy boot; no direct DOM access in extension host.

### WB11 — Integrated terminal bridge (`vm.spawn` ↔ Pseudoterminal)

- **Goal:** Open an unkernel shell in the VS Code integrated terminal with
  working input/output/resize/exit.
- **Depends:** WB10.
- **Touch:** `extensions/zcode-runtime-unkernel/src/pty.ts` (or similar),
  package.json terminal profile/commands, bridge worker API, tests/docs.
- **Steps:** expose `vm.spawn()` PTY session over the bridge; implement
  `Pseudoterminal` (`open`, `close`, `handleInput`, `setDimensions`); register
  profile “ZCode Linux (unkernel)” and command “ZCode: Open unkernel Shell”;
  forward Ctrl-C/exit and clean up on close; define reload policy clearly (MVP:
  shell ends on reload, workspace/data persist; reattach only if proven).
- **Gate:** e2e/manual: open shell from profile and command, run `uname -a`,
  `node --version`, `echo`, `ls /workspace`, resize, Ctrl-C, `exit`; no input
  leak/duplicate or dangling VM after terminal closes.
- **Rollback:** Keep shell command/profile behind the same runtime feature flag;
  WB10 Run File remains usable.
- **Guardrails:** Use existing Pseudoterminal patterns from
  `zcode-runtime-node/src/wc-shell-pty.ts` and
  `zcode-runtime-python/src/repl-pty.ts`; no new terminal RPC bus.

### WB12 — 9p OPFS workspace mount + persistent data disk

- **Goal:** Guest sees the browser workspace; edits round-trip; home/toolchains
  persist in OPFS across reloads.
- **Depends:** WB10 (Fs adapter can start with WB10 scaffolding).
- **Touch:** `extensions/zcode-runtime-unkernel/src/fs-adapter.ts`,
  `src/disk.ts`, bridge; reuse `extensions/zcode-browser-fs` / `zcode-opfs` FS
  and change events; package settings/commands; tests/docs.
- **Steps:**
  1. Implement faithful custom `Fs` adapter for stat/readdir/open/read/write/
     unlink/rename/mkdir/rmdir and errors over `zcode-opfs`; mount at `/workspace`.
  2. Wire host→guest and guest→host file-change events without loops; refresh
     Explorer/editor dirty state appropriately.
  3. Define single-writer policy: browser git owns `.git`; MVP may mount `.git`
     read-only or hide it from guest. Document/ignore `node_modules`/build
     outputs per policy; enforce workspace/file limits and handle quota errors.
  4. Persist guest home/toolchains on an OPFS data disk; add reset command and
     save-on-detach/stop ordering; verify after page reload.
- **Gate:** Tests for normal + error Fs ops; browser e2e create/edit in editor →
  visible in guest, guest-created file appears in Explorer, reload restores both
  workspace and data disk, reset clears guest data without deleting workspace
  (or as explicitly documented), `.git` remains intact.
- **Rollback:** Revert to no-mount mode with clear “workspace mount unavailable”
  diagnostic; existing browser FS unaffected.
- **Guardrails:** No host credentials/secrets in guest; avoid sync loops; never
  corrupt `.git`; respect storage quotas.

### WB13 — Network policy + on-demand Python/Go via same-origin Alpine mirror

- **Goal:** Default offline runtime can install and persist Python 3 and Go from
  a locked-down same-origin Alpine mirror; optional Wisp is user-hosted only.
- **Depends:** WB9 (repos/images), WB10, WB12 (data disk).
- **Touch:** Cloudflare Worker/Pages Function mirror route (suggested
  `deploy/cloudflare/unkernel-mirror/` or function route under
  `deploy/cloudflare/site/functions/`), `scripts/deploy-cloudflare.sh`,
  `extensions/zcode-runtime-unkernel/src/{network.ts,install.ts}` and commands,
  docs.
- **Steps:**
  1. Implement same-origin mirror routes for Alpine 3.24 `main` and `community`
     (`aarch64`) only: GET/HEAD, fixed upstream allowlist
     `https://dl-cdn.alpinelinux.org/alpine/v3.24/{main,community}/aarch64/...`,
     no arbitrary proxy, size/time limits, cache-friendly responses; allowlist
     index/APK paths and preserve package signatures.
  2. Configure guest `fetchRoutes` from unkernel (plain HTTP guest requests →
     host `fetch`); keep general egress off by default; no Wisp required for
     `apk`.
  3. Add one-click “Install Python 3” / “Install Go” plus manual `apk add`
     support: progress/cancel, errors, signature verification in guest,
     persistence on data disk; inject/ensure `main` + `community` lines.
  4. Optional Wisp setting: allow only a user-supplied `wss://` URL (or
     connector-provided local Wisp); document HTTPS package managers (`npm`,
     `pip`, Go modules) need it; never auto-start/operate a shared Workers Wisp.
  5. Add policy backend/allowlist for Wisp-enabled mode, egress diagnostics, and
     redacted logs.
- **Gate:** Fresh workspace: install Python and Go via mirror; versions match
  (Python 3.14.11, Go 1.26.12 or pinned equivalents); restart VM with network
  disabled and confirm both still run after reload; mirror rejects unlisted
  upstream/path/method; no open proxy; failure states explain offline/Wisp.
- **Rollback:** Disable mirror route/install UI; runtime stays offline-capable
  with clear install-unavailable message; no security relaxation.
- **Guardrails:** Free Cloudflare only, no R2/paid; no shared Wisp; no public
  open proxy; cache without storing user data; `OQ18` stays open until decided.

### WB14 — Runtime UX, tests, docs, observability

- **Goal:** Make the unkernel runtime understandable and regression-tested.
- **Depends:** WB10, WB11, WB12, WB13, WB16 (install UX can precede WB16 e2e).
- **Touch:** runtime extension commands/settings/status UI, `docs/unkernel-runtime.md`,
  tests, `apps/workbench` if status hook needed, `PLAN.md`.
- **Steps:** status phases (unsupported/downloading/booting/ready/stopped/
  installing/error), memory/disk indicator, notifications for browser support
  and network limits, command palette entries, settings schema, unit tests for
  bridge/Fs/output/error paths, Playwright/e2e for boot + Node script + file
  round-trip + Python/Go install where feasible, redacted diagnostics/telemetry
  hooks, docs with support matrix and limits.
- **Gate:** CI unit/e2e green; docs match measured behavior; unsupported browser
  path tested; no secret leakage in diagnostics.
- **Rollback:** Feature flag can hide runtime UX while leaving extension code
  disabled; existing runtimes unaffected.
- **Guardrails:** Do not claim Firefox/Safari support unless measured; no new
  server/control-plane requirement.

### WB15 — Spike only: full REH inside unkernel

- **Goal:** Time-boxed go/no-go memo on running arm64 REH inside the browser VM
  with a vsock/WebSocket transport shim.
- **Depends:** WB9; optional after MVP, **never blocks** WB10–WB14.
- **Touch:** spike branch/docs `docs/spikes/wb15-reh-in-unkernel.md`; no product
  integration by default.
- **Steps:** time-box to **2 engineer-days**; attempt arm64 REH image + glibc
  userland, map workbench remote protocol to `vm.connect`/vsock/MessagePort,
  measure feasibility, blockers, memory/size, security/auth. Deliver go/no-go
  memo with evidence.
- **Gate:** Memo filed with clear recommendation; no production code promised.
- **Rollback:** Discard spike branch; nothing merged affecting product.
- **Guardrails:** Not MVP; no shared cloud compute; license not a review gate.

### WB16 — Open any Git repo end-to-end + git-proxy hardening

- **Goal:** Paste any HTTPS Git repo URL, clone with real progress, edit/commit,
  hand off to unkernel, and reload into the same project; private repos use a
  PAT without URL/log leakage.
- **Depends:** git-proxy hardening can start after UP1/UP2; full runtime handoff
  waits WB12/WB13; e2e needs UP4/UP5 owned web.
- **Touch:** `packages/git-proxy/src/{allowlist,handler,proxy}.ts` + tests;
  `extensions/zcode-git`, `extensions/zcode-browser-fs`,
  `extensions/zcode-runtime-unkernel` (handoff), `extensions/zcode-remote`
  (fallback link), Welcome/Open Repository command, docs, e2e.
- **Steps:**
  1. Intake: normalize URL; optional branch/tag/depth (default shallow depth 1);
     reject credentials embedded in URLs; keep tokens out of URLs/logs.
  2. Harden `/git-proxy`: default public allowlist semantics retained, block
     localhost/private/link-local/metadata hostnames and IP literals; handle
     redirects manually with per-hop allowlist/private checks, max redirects,
     timeouts, method/header/body limits, and strip Authorization on cross-origin
     redirects; never log `Authorization`/PAT; add unit tests for SSRF paths and
     redaction.
  3. Auth: public anonymous; private via UI PAT/password from secret storage,
     sent in header only; ensure no token in DOM/URL/logs; surface 401/403.
  4. Clone progress/cancel/timeouts/quota errors; explicit limits for huge repos;
     persistence of workspace metadata/last project in OPFS; persistent-storage
     request; “reset project” action; reload restore.
  5. Handoff: after clone, lazily boot runtime on first Run/Terminal against the
     same OPFS workspace; Node runs immediately; Python/Go offer install via
     WB13; clear UI limits: no SSH, limited submodules/LFS, giant monorepo OPFS
     quota; offer remote backend fallback.
  6. E2E: public arbitrary-host repo (or Gitea test fixture) clone → edit/commit
     → run Node script in unkernel → reload restore; private repo with PAT and
     redaction check; blocked redirect/SSRF test.
- **Gate:** Proxy unit/security tests pass; browser e2e as above passes on owned
  web artifact; no secret in URL/log/DOM assertions; errors actionable.
- **Rollback:** Revert proxy hardening/UI steps independently; do not disable
  existing public clone path if a hardening step fails—fail closed only for the
  unsafe host/redirect.
- **Guardrails:** No server-side repo storage; keep proxy stateless; no PAT in
  query; no SSH promise; no LFS/submodule claims without proof.

---

## 4. Remote / sandbox lane (`SB1–SB7`, `SB9–SB10`; `SB8` retired)

> **Scope reminder:** `SB1–SB7` are for **trusted single-tenant self-hosted
> Docker** on the user's own machine (multi-tenant untrusted requires `SB6`
> microVM, KD10). `SB9–SB10` are the **free one-click connect-own-server** path;
> there is no managed cloud provisioning tier. `SB8` (Cloudflare Containers,
> Workers Paid) is retired and must not be implemented.

### SB1 — Control-plane spec + local Docker `Runtime`

- **Goal:** Finalize API/ownership/TTL/quota model and implement a trusted
  single-tenant Docker runtime in `orchestrator`.
- **Depends:** none (can run alongside initial upgrade wave).
- **Touch:** `packages/orchestrator/src/*` + tests, `packages/session-api` stub
  if spec needs types, `docs/plan-*`/API spec doc.
- **Steps:** define create/start/stop/destroy/status, volume/labels,
  workspace mount and cleanup; implement Docker runtime with no host mounts or
  host credentials; isolate network namespace; enforce per-sandbox labels for
  reaping; add unit tests with mocks + integration tests skipped only when
  Docker is unavailable; document trusted single-tenant boundary.
- **Gate:** Unit tests pass; Docker integration creates/starts/stops/destroys and
  cleans volume/container; labels permit orphan discovery; spec approved in docs.
- **Rollback:** Keep Docker runtime behind explicit setting/flag; no cloud
  provisioning path added.
- **Guardrails:** No untrusted multi-tenant Docker (KD10); no host socket/mount
  into sandboxes beyond controlled engine calls; no paid infra.

### SB2 — Authenticated `/v1/sandboxes*` + `/v1/connectors*` routes

- **Goal:** Add cookie-authenticated, ownership-checked API routes with CSRF/
  origin checks, rate limits, and enrollment secrets only in POST bodies.
- **Depends:** SB1 spec.
- **Touch:** `packages/server/src/http/app.ts`, new server route modules,
  `packages/session-api` if used, auth/cookie bridge, tests.
- **Steps:** implement routes from parent plan §4.6 (connectors enrollment/list/
  delete; sandboxes create/list/get/stop/start/delete/exec; remote attach issue
  session); require `zcode_sess` host-only cookie; reject state-changing requests
  without valid origin/CSRF; enforce per-user ownership; rate limit; put
  enrollment/one-time secrets in response body/POST only; redact logs; return
  stable error shapes (no secrets).
- **Gate:** Integration tests cover unauthenticated/CSRF/ownership/rate-limit/
  secret-in-URL rejection; no secret appears in logs or location headers;
  connector enroll/list/revoke lifecycle works against test store.
- **Rollback:** Feature-flag routes off; existing server routes unchanged.
- **Guardrails:** No `Domain=` cookies; no secrets in URLs/query; no cloud
  provisioning; do not weaken login rate limiter.

### SB3 — Pinned 1.151.1 REH image + workspace sync + `zcode-remote` create/attach UX

- **Goal:** Run a pinned REH matching the ZCode pin and seed/export workspace
  through the existing files-v1 flow.
- **Depends:** UP2 pin, SB1, SB2.
- **Touch:** image build pipeline/runbook (`deploy/docker` or new REH image
  scripts), `packages/server/src/workspace/*` reuse, `extensions/zcode-remote/src/*`,
  tests/e2e.
- **Steps:** build linux x64/arm64 REH images from `1.151.1` with digest pinned,
  no baked tokens; spawn REH bound to loopback/private network with connection
  token passed via env/args (never URL); import OPFS via files-v1 or clone via
  authenticated body; export changed files on detach; wire zcode-remote
  create/attach/disconnect UX for self-hosted backend.
- **Gate:** Image spawns in Docker; create → attach → files round-trip → detach/
  export e2e passes; token absent from browser URLs; digest recorded; no
  `--without-connection-token` exposed beyond trusted private hop.
- **Rollback:** Disable create/attach commands behind feature flag; existing
  local proxy flow remains.
- **Guardrails:** Trusted single-tenant only; no environment/secret leakage into
  image; pin image version to UP2 commit.

### SB4 — Same-origin gateway attach e2e + multi-backend routing decision

- **Goal:** Attach browser workbench through gateway to one active backend with
  HTTP resources + WebSocket transport, and explicitly decide multi-backend
  routing.
- **Depends:** SB3, SB2.
- **Touch:** `packages/server/src/reh/proxy.ts`, gateway routes/tests,
  `extensions/zcode-remote`, docs decision record.
- **Steps:** implement single-active-backend-per-session same-origin route;
  terminate browser cookie auth at gateway, inject REH token only on upstream
  hop; proxy resource paths + WS root; strip client token params; document
  decision for multi-backend (e.g., subdomain per backend or explicit deferred
  with host-only cookies); e2e create → attach → terminal/edit → stop → destroy.
- **Gate:** E2E passes through gateway; no token in browser URL; cookies host-only;
  routing decision documented with threat analysis.
- **Rollback:** Feature-flag connector attach off; keep existing direct local
  proxy flow.
- **Guardrails:** Never share `Domain=` cookies with user-controlled hosts; do
  not leak upstream headers; one active backend per session MVP.

### SB5 — Lifecycle, TTL, quotas, egress, orphan cleanup

- **Goal:** Harden self-hosted runtimes against leaks and abuse.
- **Depends:** SB1–SB4.
- **Touch:** orchestrator lifecycle/reaper, server quotas/egress policy, tests,
  metrics hooks.
- **Steps:** enforce quotas at create (CPU/memory/disk/pids), idle TTL + max TTL
  auto-stop, orphan reaping by labels on restart, idempotent destroy/cleanup,
  workspace volume cleanup, egress deny/allowlist with explicit package registry
  opt-in, audit/metadata logs redacted; tests for every path.
- **Gate:** Quota/TTL/orphan/destroy tests pass; restart leaves no dangling
  containers/volumes; egress default deny verified; logs contain no secrets.
- **Rollback:** Ship behind operator flags; never disable fail-closed cleanup.
- **Guardrails:** Do not claim untrusted multi-tenant isolation (requires SB6);
  no host mounts; no silent cleanup of unrelated containers.

### SB6 — MicroVM runtime for untrusted multi-tenant (gates multi-tenant launch)

- **Goal:** Implement Firecracker/Kata or equivalent `Runtime` with verified
  isolation boundary.
- **Depends:** SB1, SB5.
- **Touch:** `packages/orchestrator` new runtime + tests, docs, deployment
  notes.
- **Steps:** implement create/start/stop/destroy/status with microVM isolation,
  per-sandbox kernel/rootfs/volume/network namespace and quotas, snapshot/
  restore only if useful, security test plan; document Docker remains trusted
  single-tenant only.
- **Gate:** Isolation/escape review + automated runtime tests pass; only then may
  untrusted multi-tenant be enabled.
- **Rollback:** Do not enable multi-tenant route; gate stays closed.
- **Guardrails:** KD10: never expose untrusted multi-tenant on Docker; no paid
  cloud orchestrator.

### SB7 — Deployment runbook, image pipeline, CI/e2e job, docs

- **Goal:** Make self-hosted/remote path reproducible and tested.
- **Depends:** SB1–SB5, SB9 for connector runbook; can start docs once SB4 lands.
- **Touch:** `deploy/docker/README.md`, `docs/hosting-production.md`, new
  runbook/docs, CI workflow, `PLAN.md`.
- **Steps:** document Docker compose self-host, gateway DNS/TLS/cookie setup,
  REH image build/digest pipeline, connector/cloudflared option, env/secrets
  handling, smoke/e2e job; update docs and tracker. OIDC/billing remain deferred.
- **Gate:** Runbook followed on a clean machine yields working self-host; CI job
  runs unit/integration smoke; docs links valid.
- **Rollback:** Docs revert only; no production config committed.
- **Guardrails:** No credentials in docs/examples; clearly label trusted
  single-tenant; no paid-tier instructions as required path.

### SB8 — RETIRED (do not implement)

Cloudflare Containers / Workers Paid managed runtime is out of scope under the
free-infrastructure-only decision. Any request for “managed cloud sandbox”
should return to the owner; do not start this package.

### SB9 — Free connect-own-server transport spike (connector over WSS vs cloudflared)

- **Goal:** Prove/choose a free Cloudflare transport that connects the browser
  gateway to REH running on a **user-owned machine**, with no inbound ports and
  no paid plan.
- **Depends:** none for spike (first-wave); full integration needs SB2/SB4.
- **Touch:** spike prototype in `deploy/cloudflare/` (Worker/DO gateway route or
  `cloudflared` runbook), packet/CLI sketch under a new connector package, docs
  `docs/spikes/sb9-free-connector.md`; no product integration until gate.
- **Steps:**
  1. Prototype option (a): outbound WSS from user machine to a Cloudflare Worker
     + Durable Object (SQLite free backend); forward WebSocket upgrades and HTTP
     resources to loopback REH; keep DO storage minimal, use hibernation, don't
     write a row per frame; verify free-plan limits (100k req/day, 10 ms CPU,
     128 MB, 6 pending outbound connections; DO WebSocket message billing).
     Option (b): `cloudflared` tunnel + gateway hostname, document account/zone
     requirements.
  2. Measure/verify WS + HTTP proxy, large frames, reconnection/resume, device
     credential revocation, enrollment secret handling (POST body only), no
     inbound ports, no secrets in URLs/logs.
  3. Check billing safety: confirm no Workers Paid plan/feature is required;
     document quota exhaustion behavior (fail closed, no auto-upgrade).
  4. Write go/no-go with measured latency/CPU/memory/limits and chosen default +
     fallback.
- **Gate:** Minimal prototype proxies an HTTP resource and a WebSocket stream
  through the chosen free path to a local test server; reconnect after drop;
  revoking device credential blocks new attaches; limits and billing-safety
  recorded. Local-only Wisp loopback is not sufficient evidence for this gate.
- **Rollback:** No feature enabled until SB10; discard prototype if no viable
  free path.
- **Guardrails:** **No shared Cloudflare Workers Wisp**; no inbound ports; no
  paid plan; user supplies compute; never log enrollment/device secrets.

### SB10 — One-click remote UX + e2e

- **Goal:** A user can connect their own server from the IDE with a one-time
  enrollment, see online status, attach, disconnect, and revoke.
- **Depends:** SB9 chosen transport, SB2, SB3, SB4.
- **Touch:** `extensions/zcode-remote/src/*`, package contributions, server
  endpoints if needed, Playwright/integration e2e, docs.
- **Steps:** add “Connect remote server” wizard showing install/run command per
  OS (Linux x64/arm64 + Docker option); never put secret in command URL; display
  enrollment/online/offline/error status; attach via gateway and auto-reload into
  remote workspace; disconnect stops local process/session; revoke kills
  credential and gateway route; e2e covers connect → attach → terminal/edit →
  disconnect/revoke; copy explicitly says user-owned server, no managed cloud.
- **Gate:** Connector e2e passes using SB9 transport (or documented integration
  harness if full Cloudflare account is external); revoked device cannot attach;
  secrets absent from URL/logs; existing local remote flows still pass.
- **Rollback:** Hide wizard/command behind feature flag; existing remote code
  paths remain.
- **Guardrails:** Own-server only; no Workers Paid/Containers upsell path; host-
  only cookies; clear error if free quota/transport unavailable.

---

## 5. Verification and evidence map

| Check | Command / place | Required for |
| --- | --- | --- |
| Docs/format checks | `git diff --check`; Markdown review; preserve unrelated dirty files | All docs/PRs |
| Unit/typecheck/build | `pnpm test` (and targeted package tests) | Every code package |
| Toolchain check | `bash scripts/build-web.sh --check`; `bash scripts/build-server.sh --check` with Node 24.22.3 + pnpm 12.26.0 | UP1/UP3 |
| Patch cleanliness | `quilt push -a` in clean checkout; `git submodule status` | UP2 |
| Heavy owned web/REH build | GitHub Actions `CI` → Run workflow → `heavy_build=web` or `reh` (and `reh-and-e2e`) | UP3/UP4 |
| Browser e2e | `pnpm e2e:playwright` against owned 1.151.1 artifact | UP4/WB14/WB16 |
| Remote strict e2e | `ZCODE_E2E_REH_STRICT=1 pnpm e2e:reh`; PTY required: `ZCODE_E2E_REH_PTY_REQUIRED=1` | UP4/SB4 |
| Static size gate | `find <tree> -type f -size +26214400c` must be empty; target max ≤20 MiB; marker owned | UP5/WB9 |
| Deploy dry-run | `scripts/hosting-dry-run.sh` (update as needed) + manual Cloudflare free deploy | UP5/SB7 |
| Runtime POCs | Node direct scripts / Chrome CDP harness under temp dir; rebuild image offline per WB9 | WB9–WB13 |

**Current local caveats:** ~9.5 GiB free disk means UP3/UP4/UP5 heavy builds must
run in CI; no live Cloudflare deployment or Docker/microVM verification has been
performed during this planning task.

---

## 6. Copy-paste handoff prompts

> These prompts are for the owner to dispatch **after** lifting the docs-only
> phase. Paste the relevant package brief from §2–§4 as well.

### 6.1 Conductor kickoff (Muse Spark)

```text
You are Muse Spark orchestrating ZCode implementation as a Conductor. First read,
in order: AGENTS.md, PLAN.md §4.8/§9/§10, docs/plan-vscode-1.151-browser-runtimes.md,
and docs/plan-vscode-1.151-browser-runtimes-execution.md.

Do not start implementation until the owner confirms the docs-only phase is lifted.
Locked constraints: Cloudflare free infrastructure only; no paid Workers/Containers,
R2 asset proxy, or other clouds; owned 1.151.1 web bundle must have every file
<=26,214,400 B (target <=20 MiB), no silent vscode-web@1.91.1 fallback; one-click
remote connects user-owned servers only; unkernel image must bake pinned Node LTS
+npm (no first-run Node download), Python/Go on demand; Wisp optional on user's
connected machine or user-supplied URL only (never shared Workers Wisp); no secrets
in URLs; preserve unrelated working-tree changes; keep the UP2 bump isolated from
feature work.

Wave 0 dispatch (once authorized):
1. Agent U: execute UP1 then UP2 using the package briefs in §2 of the execution
   plan. One agent owns the upgrade lane; do not mix WB/SB code into the bump.
2. Agent W: execute WB9 (image pipeline + browser/JSPI/COEP feasibility spike)
   using §3 WB9 and the POC numbers in §1.
3. Agent S: execute SB9 (free Cloudflare connect-own-server transport spike) using
   §4 SB9; local Wisp loopback POC is not a substitute for gateway/transport proof.

Wait for those results before dispatching UP3/WB10/SB1+/SB10. For each task require:
files changed, exact commands + measured results, gate PASS/FAIL, rollback path,
open risks, and tracker/docs update. Fail closed if a free quota or size gate is
exceeded. Do not deploy to paid plans.
```

### 6.2 UP1 + UP2 agent brief (paste after authorization)

```text
You own ZCode upgrade wave 0: UP1 (toolchain prep) then UP2 (submodule bump).
Read docs/plan-vscode-1.151-browser-runtimes-execution.md §1.2–1.3 and §2 UP1/UP2,
plus the parent plan §1.3/§1.5. Target VS Code 1.151.1 at
5333c1dd678257d8b3d71cbd683e0923ad2d3d0d; target toolchain Node 24.22.3 and pnpm
12.26.0 (inside vendor/vscode only).

UP1: update scripts/build-web.sh, scripts/build-server.sh, heavy CI jobs, and docs
so --check enforces exact versions and pnpm is isolated from root pnpm@11.11.0.
Remember: `npx pnpm@12.26.0 --version` prints 11.11.0 from repo root; assert with
cwd=vendor/vscode or NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS=false. Do not change
root packageManager or lockfile.

UP2: update vendor/vscode submodule to 1.151.1, drop patches/0002, revalidate/drop
0001 or rebase minimally, rebase 0003 or move branding to zcode-welcome, update
patches/series, scripts/add-vscode-submodule.sh, docs/vscode-pin.md. Do not run a
heavy local build (only ~9.5 GiB free). Keep this PR free of runtime/remote features.

Report: commit SHA, files, check outputs, quilt/submodule status, and any blockers.
```

### 6.3 WB9 spike agent brief (paste after authorization)

```text
You own WB9: ZCode unkernel image pipeline + browser feasibility. Read
docs/plan-vscode-1.151-browser-runtimes-execution.md §1.4–1.5, §1.8, and §3 WB9.
Pin unkernel 0.3.0-261211-8c60aa6. Build a reproducible Alpine 3.24.4 aarch64 image
with Alpine main+community enabled and pinned nodejs=24.24.0-r0 + nodejs-libs +
npm=11.12.1-r0 baked in; remove/override /usr/lib/kw/bin Node/npm download shims;
Node/npm must work offline with network disabled. Do not ship an EROFS or chunk
above Cloudflare's 26,214,400 B hard cap (target <=20 MiB); if the single image is
larger, split/chunk or reduce it and verify loading. Serve same-origin with Range.
Test Chrome COOP same-origin/COEP credentialless + worker:true cpus:2; attempt
Firefox 153+ and Safari 27+ and record honestly if unverified.

The local POCs (P3–P5) showed the packages install, but the rebuilt image, offline
boot, hash/size manifest, and browser matrix are still unproven. Deliver the build
script/manifest/docs and a PASS/FAIL gate report; fail closed if the asset limit or
offline Node requirement fails. Do not implement WB10 or change VS Code pin.
```

### 6.4 SB9 spike agent brief (paste after authorization)

```text
You own SB9: prove a free Cloudflare connect-own-server transport. Read
docs/plan-vscode-1.151-browser-runtimes-execution.md §1.6/§1.8 and §4 SB9.
Constraints: user-owned REH only, outbound-only from user's machine, no inbound
ports, no Workers Paid/Cloudflare Containers/other clouds, no shared Workers Wisp,
no secrets in URLs/logs. Prototype (a) ZCode connector over WSS terminated by a
free Worker + Durable Object (SQLite backend, minimal storage/hibernation) versus
(b) cloudflared tunnel + gateway. Measure/prove HTTP resource proxying and
WebSocket stream proxying, reconnect/resume, revocation, and free-tier quotas
(100k req/day, 10 ms CPU, 128 MB, 6 pending outbound connections, DO WS message
billing). Fail closed if quota/billing safety cannot be shown. Deliver a go/no-go
memo with evidence and chosen default/fallback; do not integrate product UX yet.
```

### 6.5 Follow-up package dispatch template

```text
Execute ZCode package {ID} ({name}) from
docs/plan-vscode-1.151-browser-runtimes-execution.md §{section}. Read the full
brief plus its referenced parent-plan sections and POC ledger. Verify dependencies
{IDs} are merged. Stay strictly within the listed Touch files; do not include
unrelated feature work. Follow all global guardrails (Cloudflare free only, no
silent downgrade, no URL secrets, no first-run Node, no shared Wisp, preserve dirty
files). Run every Gate command, paste actual output/measurements into the PR, and
report PASS/FAIL, rollback, and remaining risks. Stop and ask the owner before any
paid plan, scope expansion, or gate bypass.
```

---

## 7. Change log for this execution plan

| Date | Change |
| --- | --- |
| 2026-12-26 | Created execution plan from completed lightweight POCs: toolchain/pnpm isolation, 1.151.1 build layout, unkernel direct/Chrome worker boots, Alpine Node/npm/Python/Go installs, Wisp loopback, static 25 MiB boundary, deploy fallback audit; added per-package briefs and copy-paste handoff prompts. Docs-only; no pin/code/deploy changes. |
