# Plan: VS Code 1.151 upgrade, open-any-repo runtime (unkernel), and one-click remote backends on Cloudflare

| Field | Value |
| --- | --- |
| **Status** | Planning + lightweight POCs complete — docs-only; no implementation or pin bump yet |
| **Last updated** | 2026-12-26 |
| **Current pin** | `1.129.0` · `125df467…` ([vscode-pin.md](./vscode-pin.md)) |
| **Upgrade target** | `1.151.1` · `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d` (stable, 2026-12-19; verified latest stable tag and GitHub latest release on 2026-12-25) |
| **Hosting constraint** | **Cloudflare only, free infrastructure only** (owner decision 2026-12-25). No paid compute or other cloud providers. Free tier hosts the static workbench + gateway; free one-click remote connects a user-owned server. |
| **Execution plan** | [`plan-vscode-1.151-browser-runtimes-execution.md`](./plan-vscode-1.151-browser-runtimes-execution.md) — measured POC ledger, per-package briefs, gates, rollback, copy-paste handoff prompts |
| **Related** | ADR [0001](./adr/0001-server-agnostic-ide.md) · ADR [0002](./adr/0002-browser-remote-workspace-sync.md) · [plan-server-agnostic-ide.md](./plan-server-agnostic-ide.md) · `PLAN.md` §4.8 |
| **Tracker IDs** | `UP1–UP5` (upgrade + Cloudflare hosting) · `WB9–WB16` (browser runtimes + open any repo) · `SB1–SB10` (remote backends / sandboxes) |

This document is a research snapshot plus a staged plan. Package IDs are added to
`PLAN.md` §4.8 as **remaining**; none are started. Completed lightweight POC
measurements, task briefs, and handoff prompts are in the
[execution plan](./plan-vscode-1.151-browser-runtimes-execution.md).

---

## 0. Where ZCode stands (2026-12-25)

**Shipped and green**

| Area | Current state |
| --- | --- |
| Product IDE | VS Code Web at `/`; debug SPA at `/debug/` (DEV only) |
| Pin | `1.129.0` (`125df467…`), pinned 2026-07-17, with three quilt patches |
| Owned web build | `vscode-web-ci` esbuild bundle staged to `dist/vscode-web` (source `owned`) |
| Owned server build | `vscode-reh-<platform>-<arch>` → `dist/server`; CI heavy jobs |
| Browser workspace | ZenFS **OPFS** primary + IndexedDB fallback; `zcode-browser-fs` |
| Git | Browser projects (multi-project switch/delete), isomorphic-git clone/commit/push, `/git-proxy` default allows `*` public HTTPS with private/link-local blocked; Welcome/Open Repository accepts HTTP(S) URLs; PAT for private repos |
| Remote attach | `zcode-remote` Tier 1 reload attach; cookie → REH token bridge; WS1–WS3 workspace import/export; REH loopback-only behind same-origin cookie proxy |
| Execution backends | `zcode-runtime-core` registry; `zcode-runtime-python` (Pyodide), `zcode-runtime-node` (WebContainers + worker fallback), `zcode-runtime-remote` (`/v1/exec`) |
| Hosting | Cloudflare Pages + Worker + same-origin Pages Function for git-proxy; silent fallback to `vscode-web@1.91.1` for CDN because owned 1.129 bundle > 25 MiB |

**What the next product step must deliver**

1. **Upgrade the editor**: move the pin from `1.129.0` to `1.151.1` (22 stable
   minors) and rebuild owned web + REH artifacts on the new pnpm/gulp toolchain.
2. **Open any Git repo in the browser and run it locally**: browser clone for
   arbitrary public/private HTTPS repos, then a real local Linux runtime using
   **unkernel** with **Node.js preinstalled as part of the runtime**, and
   **Python / Go installed on demand** (not required to boot or edit).
3. **One-click backend remote server**: from the browser UI, get an external
   backend running VS Code Server (REH) and attach to it. Everything stays on
   **free Cloudflare infrastructure**: Cloudflare hosts the static assets,
   APIs, git-proxy and the gateway, but free Cloudflare has no compute to run
   REH. One-click therefore means **connecting a server the user owns**
   (laptop/home server/VM) through a Cloudflare-hosted gateway/connector
   (`SB9`). Workers Paid / Cloudflare Containers are **out of scope**.
4. **Owned-host reliability**: stop serving the dogfood `vscode-web@1.91.1` on
   Cloudflare; serve the owned 1.151.1 assets **split so every file is under
   Cloudflare's 25 MiB limit**, with COOP/COEP and same-origin APIs, and fail
   closed if the split ever can't hold.

**Decisions locked 2026-12-25 (owner):**
- Hosting: Cloudflare only, free infrastructure only (no paid compute).
- Owned web bundle: **split bundle under 25 MiB** (`UP5`); no R2 proxy fallback.
- Remote backend: **free connect-own-server only**; no managed Containers tier.
- unkernel code can live in the **same public repo** under a nested dir with its
  own license (separate repo also fine); license/attribution is **not a review
  gate**.
- Node: bake a **pinned Node.js LTS + npm** into the ZCode unkernel image;
  Python 3 and Go install on demand.
- Wisp (if used) runs **on the user's own machine** through the ZCode connector,
  never as a shared Cloudflare Workers relay (free-limit/billing risk).
- Still open: `OQ18` (whether Alpine mirror alone is enough for MVP / Wisp UX).

---

## 1. Upgrade assessment: `1.129.0` → `1.151.1`

### 1.1 Target

| Field | Value |
| --- | --- |
| Tag | `1.151.1` |
| Commit | `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d` |
| Published | 2026-12-19 |
| Gap from pin | 1.130 … 1.151 (22 stable minors, ~5 months) |
| Verified | Latest stable tag and latest GitHub release as of 2026-12-25 (no 1.152+ release yet) |

### 1.2 Upstream changes relevant to ZCode

Collected from the 1.130–1.151 release notes. **Verified as release-note claims;
each needs a smoke check against the owned build before we depend on it.**

#### Web workbench and runtime (positive for ZCode)

- **Web/desktop parity features in recent releases:** PDF preview in VS Code for
  the Web (1.149), HTML auto-reload, integrated-browser remote-file preview gated
  by `workbench.browser.enableRemoteProxy`, plus browser element inspection.
- **Rust/WASM `@vscode/diff`** became the default diff implementation in 1.151
  (experimental from 1.148). `remote/web/package.json` now ships it; this affects
  web packaging and runtime `node_modules` staging.
- **Experimental WASM TextMate** (`editor.textMateWebAssembly`, 1.149) and
  **experimental GPU renderer** (`editor.experimentalGpuAcceleration` via
  WebGPU/WebGL2, 1.150). Both are opt-in; neither is required for the upgrade.
- **Integrated browser** improvements (`workbench.browser.*`): agents can drive
  an embedded browser and reload HTML files. This is not the remote backend.
- **Dictation** does not support VS Code for the Web (transcription runs on the
  local client); do not plan around it for the browser mode.

#### Agent Host / Remote (context, not a REH replacement)

- Dedicated **Agent Host** process and **Agent Host Protocol (AHP)** v1.0 in
  1.144, v1.1 with TCP port forwarding in 1.148. Remote agent hosts, Remote
  Environments editor, Dev Container sessions/agents, GitHub Environments, and
  sandbox profiles (Linux `bwrap` / `slirp4netns`) are agent-session features.
- AHP is **not** the VS Code remote/REH protocol and does not replace the
  existing `remoteAuthority` + REH WebSocket path. Ignore it for the editor-attach
  plan and revisit only if ZCode adopts VS Code's agent UI.
- **Deprecations:** the Local harness was deprecated in 1.146 with removal in
  February 2027; macOS 13/14 and 32-bit ARM Linux support ended after 1.150.
  Windows sandboxing is unsupported for Local harness. No direct blocker for
  ZCode's web + Linux server targets.

### 1.3 Build/toolchain deltas — concrete blockers

Upstream 1.151.1 changed how it is built. The current scripts and CI assumptions
are written for the 1.129 npm/gulp layout.

| Area | 1.129 (current ZCode scripts) | 1.151.1 | Impact |
| --- | --- | --- | --- |
| Node | `.nvmrc` 24.18.0; scripts only compare major | `.nvmrc` **24.22.3**; upstream `preinstall` checks exact Node minor + package manager | Heavy CI jobs must install exact Node `24.22.3`; `--check` should report/fail on exact version, not only major |
| Package manager | npm + `package-lock.json` inside `vendor/vscode` | **pnpm 12.26.0** (`packageManager`), `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.pnpmfile.mjs`; no `package-lock.json` | `build-web.sh` / `build-server.sh` `npm ci` must become pinned pnpm install (isolated from root `pnpm@11.11.0`); heavy CI must provision pnpm 12.26.0 explicitly. POC: `npx pnpm@12.26.0 --version` prints 11.11.0 from repo root, 12.26.0 from `vendor/vscode` cwd |
| Build tasks | `build/gulpfile.compile.ts` provides `compile-build-without-mangling` | `gulpfile.compile.ts` removed; gulp tasks refactored into `build/lib/compilation.ts` and `build/next/*`; bundles are esbuild + `--mangle-privates` in minified mode | `patches/0002-build-reh-use-compile-without-mangling.patch` is **obsolete**; `build-server.sh` fallback to `compile-build-without-mangling` is dead and must be replaced by the new task flow |
| Task names | `vscode-web-ci`, `vscode-reh-<platform>-<arch>` | Still present (`gulpfile.vscode.web.ts`, `gulpfile.reh.ts`), plus new `reh-web` / `server-web` targets and `-min` variants | Scripts must re-verify which task each package strategy invokes; CI marker/verification steps should be refreshed |
| Web runtime deps | staged from `vendor/vscode/node_modules` by `stage-vscode-web-node-modules.sh` | web package now includes `@vscode/diff`, xterm v6 beta packages, and upstream flattens production deps via `getFlatProductionDependencies`; pnpm layout changes where deps live | Staging from workspace root is unreliable under pnpm; stage from the **packaged web output** or a pnpm-aware resolver, and re-check the full runtime module list (oniguruma, `@vscode/diff`, etc.) |
| Quilt patches | 0001 (copilot type), 0002 (REH without-mangling), 0003 (walkthrough branding) | Patch context moved; 0002's target file is gone; Copilot source and welcomed/walkthrough code changed | 0002 dropped; 0001 and 0003 revalidated/rebased. Prefer deleting 0001 if upstream fixed it and moving walkthrough/branding out of core (already partly covered by `zcode-welcome`) |
| CI | heavy jobs Node 24, no explicit pnpm version | Need exact Node 24.22.3 + pnpm 12.26.0 in `scripts/build-*.sh` and workflows | Heavy `vscode-web-build`, `vscode-reh-build`, and R6 e2e jobs need both |

### 1.4 Cloudflare-only hosting: what is possible free, and what is not

Owner decision (2026-12-25): **all ZCode hosting is Cloudflare, on free
infrastructure only.** No other cloud provider and no paid compute. This section
records only Cloudflare free facts and the chosen design.

`deploy/cloudflare/README.md` and `scripts/deploy-cloudflare.sh` document that
the owned 1.129 esbuild workbench bundle is **~33 MiB**, above the **25 MiB per
file** limit of Cloudflare Pages and Workers Static Assets. The deploy script
silently stages third-party **`vscode-web@1.91.1`** for CDN instead. That is a
large behavior/security gap and must not become the long-term path.

| Cloudflare capability | Free plan facts (checked 2026-12-25) | Fit for ZCode |
| --- | --- | --- |
| **Workers Static Assets (Pages equivalent)** | Static asset requests free/unlimited; **25 MiB/file**, file-count cap; custom headers via `_headers`; same-origin routing | **Chosen** home for owned web tree: split bundle so every file is <25 MiB. COOP `same-origin` + COEP `credentialless` headers supported |
| **R2 + same-origin Worker** | R2 free: 10 GB-month, 1M Class A + 10M Class B ops/month, free egress; Worker Free: 100,000 requests/day, 10 ms CPU, 128 MB memory, 6 simultaneous outgoing connections waiting headers | **Not chosen** (owner picked split bundle); would only add Worker request limits to asset serving |
| **Cloudflare Pages** | Same 25 MiB/file cap as Static Assets; Functions for same-origin git-proxy | Keep only as optional shell / existing deployment; same size constraint |
| **Workers KV / D1 / Durable Objects** | Durable Objects (SQLite backend) are available on Workers Free: 100,000 requests/day, WebSocket messages billed at 20:1 ratio; Workers Free CPU 10 ms/invocation, 128 MB memory | Good for gateway/session metadata/connector rendezvous (within quotas). **Cannot run REH** (no Linux processes, native binaries, or full Node/glibc) |
| **Cloudflare Tunnel (`cloudflared`)** | Free outbound-only tunnel from a user-controlled machine to Cloudflare; no inbound ports; can route a hostname to a local service | Makes **connect your own server** one-click-ish and keeps all public ingress on Cloudflare. Requires the user to supply compute (laptop/NAS/home server/VPS) and a tunnel credential |
| **Cloudflare Workers Wisp relay idea** | Workers can open outbound TCP (`connect()`) and terminate WebSockets, but free plan has 10 ms CPU, 100k req/day, 6 pending outbound connections, 128 MB; DO WebSocket messages consume request quota | **Rejected for product Wisp**: upstream `wisp-server-workers` caps at 6 streams and says small API clients only; shared Wisp on Workers Free would hit quotas and risks accidental paid-plan spend. Wisp runs on the user's connected machine instead (optional; user-supplied URL supported) |

**Hard conclusion:** free Cloudflare has no compute to run VS Code Server/REH.
The free product offers:

1. **Browser-only mode** — static workbench + `/git-proxy` + browser runtime
   (`unkernel`) on Cloudflare Free.
2. **Connect remote server (free, one-click)** — user runs the ZCode connector/
   tunnel on their own machine or VM; Cloudflare hosts the gateway and fronts
   the browser session. No Cloudflare account is required for the user (built-in
   connector over WSS to a Worker/Durable Object is preferred; `cloudflared` is
   the alternative once a hostname/tunnel is configured).

**Chosen owned-assets path (`UP5`):** **split the bundle so every file is under
25 MiB** and serve it from Cloudflare Static Assets (free unlimited static
hits). Keep `/git-proxy` on a same-origin Worker. Make deploy fail closed: if
the owned tree exceeds limits, fail loudly; never silently swap in
`vscode-web@1.91.1`. (R2 + same-origin Worker was considered and is not the
plan.)

**Out of scope:** Workers Paid / Cloudflare Containers managed provisioning —
requires a paid plan ($5/mo minimum) and conflicts with the free-infrastructure
decision. No managed cloud workspace tier is planned.

**Acceptance for `UP5`:** production serves owned 1.151.1 assets (every file
<25 MiB) with COOP/COEP headers and same-origin `/git-proxy` from Cloudflare
free limits; `deploy-cloudflare.sh` fails rather than downgrading; split-bundle
approach recorded in deploy docs.

### 1.5 Upgrade phases (`UP*`)

| ID | Work package | Gate / acceptance |
| --- | --- | --- |
| **UP1** | Toolchain prep: document/isolate exact Node 24.22.3 + pnpm 12.26.0 for the submodule; update `build-*.sh --check` to enforce exact versions; provision isolated pnpm in heavy CI jobs | `--check` verifies exact Node/pnpm; root monorepo stays on its own pnpm/Node |
| **UP2** | Submodule bump to `1.151.1` (`5333c1dd…`); quarantine/revalidate patches: drop `0002`, rebase/drop `0001`, rebase `0003` or move branding to `zcode-welcome`; update `docs/vscode-pin.md`, `scripts/add-vscode-submodule.sh` default, and CI comments | `quilt push -a` clean or minimal justified patches; pin docs match submodule SHA |
| **UP3** | Adapt `scripts/build-web.sh`, `scripts/build-server.sh`, `scripts/stage-vscode-web-node-modules.sh` to pnpm + refactored gulp tasks (`esbuild-vscode-web*`, `vscode-web-ci`, `vscode-reh-*`); stage web node_modules from the packaged tree | Owned web tree builds locally on a fat runner; marker `.zcode-vscode-web.json` says `source: owned`; no references to dead gulp tasks |
| **UP4** | Rebuild owned web + REH in heavy CI and run existing gates: `pnpm test`, `pnpm e2e:playwright`, `ZCODE_E2E_REH_STRICT=1 pnpm e2e:reh`, `ZCODE_E2E_REH_PTY_REQUIRED=1`; fix regressions (bootstrap, extension host, CSP, REH spawn) | All existing e2e/smoke gates green on 1.151.1 |
| **UP5** | Split the owned web bundle so every file is under Cloudflare's 25 MiB static-asset limit (chosen path); fail-closed deploy when any file exceeds it; remove silent `vscode-web@1.91.1` fallback; refresh `docs/vscode-web.md`, `docs/hosting-production.md`, `deploy/cloudflare/README.md`, `PLAN.md` | Live deploy serves owned 1.151.1 assets from Cloudflare Static Assets free limits; deploy fails rather than downgrading; split-bundle approach recorded |

**Sequencing note:** do the bump as its own change set with no feature work
mixed in. Prior feature work (unkernel, remote backends) should not merge while
the pin move is in flight, so regressions are attributable.

---

## 2. Opening any Git repo in the browser and running it locally

### 2.1 Browser repo open (existing + gaps)

ZCode already ships most of the browser half: `zcode-browser-fs` (OPFS/IDB),
isomorphic-git in a worker, `/git-proxy` (stateless same-origin CORS proxy,
default allows any public HTTPS host while blocking localhost/link-local/private
IPs), multi-project workspaces, and Welcome/Open Repository accepting HTTP(S)
URLs. `WB16` closes the end-to-end experience:

1. **Intake**: paste any HTTPS Git URL (GitHub, GitLab, Bitbucket, Codeberg,
   self-hosted Gitea/Forgejo, etc.), optional branch/tag and depth (default
   shallow depth 1). Normalize URL, reject credentials embedded in URLs, and
   keep tokens out of URLs.
2. **Auth**: public repos work anonymously. Private repos take a user/password
   or PAT entered in UI and stored via existing config/secret mechanism; the
   credential is sent in the `Authorization` header through `/git-proxy` and
   must be redacted from logs. SSH remotes are **not** supported in browser
   mode; direct users to the remote backend (or Wisp+git in guest in a later
   phase).
3. **Clone/progress**: clone into the workspace's OPFS root with the existing
   progress UI; handle quota errors, timeouts, cancellations and huge repos
   gracefully. The Worker git-proxy needs SSRF hardening (allowlist is global by
   default; block redirect-to-private ranges) and no logging of auth headers.
4. **Persistence**: keep workspace metadata in OPFS and restore the last project
   on reload; request persistent storage; add a clear "reset project" action.
5. **Known limits to state in UI**: isomorphic-git does not implement full
   submodule/LFS workflows and cannot use SSH; large monorepos may exhaust OPFS
   quota; for those cases offer "Open in remote server" once `SB*` lands.
6. **Handoff to runtime**: after clone the workspace is immediately editable.
   The integrated runtime boots lazily on first Run/Terminal (see §3), mounts
   the same OPFS workspace, and runs Node (already present in the runtime image)
   or installs Python/Go on demand.

**Acceptance for `WB16`:** a user can paste a public repo URL, see it clone with
progress, edit, commit, and run a Node script inside unkernel; a private repo
works with a PAT without the secret appearing in URLs or logs; reload restores
the project and workspace; failures produce actionable errors.

---

## 3. Browser-native runtime with unkernel (`WB9–WB15`)

### 3.1 Why unkernel

[`pithings/unkernel`](https://github.com/pithings/unkernel) is a real Linux 7.x
kernel compiled to a single WebAssembly module, with an MMU, ext4, TCP/IP and a
scheduler. It boots an aarch64 userland (Alpine/Debian binaries) in the browser
and exposes a JavaScript SDK plus PTY/exec, vsock, OPFS disks, snapshots, and
9p host mounts. It does **not** require a server for local execution.

**Facts verified from npm/GitHub and repo docs on 2026-12-25:**

| Fact | Value |
| --- | --- |
| npm version | `0.3.0-261211-8c60aa6` (snapshot/prerelease version scheme) |
| Package license | `MIT AND GPL-2.0-only` — JS SDK/page (`js/`, `web/`) MIT; shipped Linux kernel and some guest GL/Vulkan glue are GPL-2.0-only/GPL-2.0-or-later; distro images keep their own licenses |
| Package size | ~18.4 MB unpacked, 23 files; no runtime npm dependencies |
| Node requirement (for Node-side SDK/CLI/build) | `node >= 24.20` |
| Browser support | Chrome/Edge 137+ (desktop + Android), Firefox 153+, Safari 27+ / iOS 27 |
| Hard requirement | **JSPI** (`WebAssembly.Suspending`); `checkSupport()` reports what is missing |
| Sizes (reference) | page download ~10 MB; Alpine image ~4 MB; Debian image ~78 MB; kernel ~8.4 MiB (SMP variant extra); a 2 GiB guest snapshot encodes to ~46 MiB |
| Worker mode | Supported and recommended; multi-CPU/SMP requires **cross-origin isolation** (COOP `same-origin` + COEP) + `worker: true`; single CPU can run inline but competes with UI; worker mode is marked experimental |
| Memory | No ballooning; host retains touched guest memory (`process.memoryUsage().arrayBuffers`); snapshots grow with RAM; each SMP CPU adds boot time and guest memory (~9 MiB, 24 once code cache grows) |
| Image/distro model | Base bundle `unkernel.wasm` + read-only distro image (`alpine.erofs`/`debian.erofs`) fetched lazily with Range requests + writable data disk (OPFS/IDB in browser); guest is aarch64; x86 binaries only via slow emulation |
| Node upstream behaviour | unkernel ships a `node` shim that **downloads** the newest LTS (~63 MB) into `~/.local/bin` on first use. This is **not** acceptable for ZCode's "Node is part of the runtime" requirement — we must bake Node into the ZCode image |
| Python / Go upstream behaviour | Alpine packages `python3` and `go` (community) installed with `apk add`; Debian uses `python3` / `golang-go`. Package indexes are prefetched by the unkernel web page over plain HTTP/Wisp; installs need network |
| Known network limits | Browsers have no raw TCP/UDP/DNS; requires a **Wisp** WebSocket proxy or host `fetch` routes. `fetchRoutes(inner, routes)` answers guest plain-HTTP port-80 GET/HEAD requests through the host's `fetch()`; other traffic goes to Wisp. Wisp has no half-close/no DNS/no connect ack unless custom resolver, no IPv6, no inbound connections. `vm.connect()`/`vm.fetch()`/`--forward` reach guest servers over vsock |
| Licensing / repo placement | **Not a blocker or review gate** (owner decision 2026-12-25): unkernel code can live in this public repo under a nested dir carrying its own license (or in a separate repo); license terms are not a gating concern. Keep upstream package/source versions pinned for reproducibility |

### 3.2 ZCode runtime image: Node built in, Python/Go on demand

The runtime must be a polished product, not "Alpine boots and then downloads
Node". Design:

**ZCode base image (`zcode-alpine-node`)**
- Built from unkernel's image pipeline on **Alpine 3.24.4 aarch64** with `main` +
  `community` repositories enabled. Bake Node LTS + npm from Alpine's **signed
  musl packages** pinned as `nodejs=24.24.0-r0` + `nodejs-libs=24.24.0-r0`
  (main) and `npm=11.12.1-r0` (community), on `PATH` (`node`, `npm`, `npx`).
  Version pinned by ZCode and recorded in the image metadata. This replaces
  unkernel's first-run download shim (`/usr/lib/kw/bin/{node,npm}` must be
  removed or shadowed by `/usr/bin`; no download fallback). Official
  `nodejs.org` arm64 tarballs are glibc; the unofficial musl tarball is ~67.7 MB
  and is not baked.
  - **POC (2026-12-26):** in an Alpine 3.24.4 guest, appending `community` +
    `apk add --no-cache nodejs npm` took 3,520 ms, installed `node v24.24.0` /
    `npm 11.12.1`, and grew the guest to 78.1 MiB in 33 packages (49,169,792-byte
    `/usr/bin/node`); `/usr/lib/kw/bin/node` still existed but was shadowed by
    `/usr/bin/node`. This was an ephemeral guest, not a rebuilt EROFS/offline
    boot. Package download sizes alone are ~38.5 MB compressed, so the built
    image may exceed the 25 MiB static-file cap: WB9 must measure the image and
    split/chunk or reduce it below the limit.
- Keep a small core image: shell, coreutils/busybox, `apk` tooling, TLS certs,
  git maybe optional, Node + npm. **Python 3 and Go are not preinstalled** by
  default; base stays lean and fast to boot. Include `community` in
  `/etc/apk/repositories` because `go` is not in `main` (POC: main-only
  `apk add go` failed in 479 ms; with community it installed in 6,588 ms).
- Include offline readiness: `node --version` and simple JS execution work with
  network disabled. Document pre-baked global packages (none or minimal).
- Assets are content-hashed, immutable, same-origin with Range support; **every
  served file must be ≤26,214,400 B** (Cloudflare 25 MiB hard cap; target
  ≤20 MiB), including image chunks/layers. Pin unkernel version + ABI
  (`KW_ABI_VERSION`) and refuse mismatched kernel/image pairs at boot (show a
  clear update message).
- Build/publish as a ZCode release asset alongside `unkernel.wasm`; record
  SHA-256, size and source for reproducibility. Verify `checkSupport()` before
  downloading heavy assets.

**On-demand toolchains**
- First Run/Terminal requiring Python or Go shows a one-click "Install Python 3"
  / "Install Go" action (and `apk add` works manually in terminal). Packages are
  installed into the writable data disk overlay and persist across reloads.
  - **POC:** `apk add --no-cache python3` took 2,145 ms
    (`Python 3.14.11`, 51.4 MiB in 36 packages); `apk add --no-cache go` took
    6,588 ms (`go1.26.12 linux/arm64`, 173 MiB installed / 187.0M under
    `/usr/lib/go`, rootfs 347.5 MiB in 33 packages). Both need WB9/WB13 image and
    mirror wiring before shipping.
- Stage 1 install path: `apk add python3` / `apk add go` over **same-origin host
  fetch routes** that mirror Alpine's package repository (the mirror supports
  plain HTTP; the page intercepts the guest's port-80 requests and fetches the
  upstream over HTTPS through the same-origin Worker, avoiding CORS and Wisp).
  Show progress, cancellable, cache indexes/packages. Verify package signatures
  in guest as Alpine normally does.
- Stage 2 install path: HTTPS package managers (`npm install`, `pip install`,
  Go module downloads) need full TCP/TLS. unkernel supports this through a
  **Wisp relay** configured by setting/URL. Hosting policy:
  - **Default:** optional Wisp running on the **user's own connected machine**
    (bundled/opt-in alongside the ZCode connector using `@mercuryworkshop/wisp-js`
    or the `finalwisp` Rust binary), reached through the existing Cloudflare
    gateway/connector; no inbound ports and no extra cloud bill.
  - **Advanced:** user-configured self-hosted `wss://` Wisp URL (user's VPS/NAS).
  - **Not planned:** ZCode-operated/shared Wisp on Cloudflare Workers (free-plan
    quotas, abuse/open-proxy risk, and risk of accidental paid spend), or
    relying on public `wisp.unkernel.dev` (origin-gated, no guarantee).
- If the user has no Wisp relay, show a clear offline/allowlisted mode: Node
  builtins/local packages work; Python/Go can be installed from the Alpine
  mirror; HTTPS package installs explain what setting to configure.
- Egress policy defaults to none except the same-origin Alpine mirror route.
  `policyBackend`/allowlist restrict hosts when Wisp is enabled. Guest code is
  untrusted code in the page origin: do not mount browser credentials/extension
  secrets into the guest; redact runtime logs.

### 3.3 Architecture: `zcode-runtime-unkernel` as an execution backend

Reuse the existing `zcode-runtime-core` registry and UI surfaces. Do **not**
change the workbench's product FS or require a reload.

```text
┌──────────────────────────────────────────────────────────────┐
│ VS Code Web workbench (browser UI)                            │
│  workspace: zcode-opfs (OPFS)  ·  Run File / tasks / terminal │
│  runtime UI: zcode-runtime-unkernel (web extension)           │
└───────────────┬──────────────────────────────────────────────┘
                │ postMessage / BroadcastChannel control API
┌───────────────▼──────────────────────────────────────────────┐
│ unkernel Web Worker (isolated)                                │
│  pinned unkernel.wasm  ·  aarch64 Alpine ZCode image (Node)   │
│  /workspace ◄── 9p mount ──► custom Fs adapter (ZenFS/OPFS)   │
│  writable data disk: OPFS (home, apk-installed Python/Go)     │
│  net: same-origin fetchRoutes mirror (offline default)        │
│       + optional Wisp on user's connected machine (npm/pip/go modules) │
└──────────────────────────────────────────────────────────────┘
```

Mapping to existing ZCode abstractions:

| ZCode surface | unkernel primitive | Notes |
| --- | --- | --- |
| `zcode-runtime-core` provider | `createKernel({ worker: true, ... })` | One VM per workspace/session, behind a typed provider; feature-detect with `checkSupport()` |
| Run File / task exec | `vm.exec()` | Reuse output/status channels from existing runtime status bars |
| Integrated terminal (Pseudoterminal) | `vm.spawn()` PTY session (`resize`, `kill`, `close`, `detachable`) | Bridge stdin/stdout; support detach/reattach across reload where feasible |
| Workspace files | 9p mount over vsock; custom `Fs` adapter over `zcode-opfs` (or `MemoryFs`/`nodeFs`) | Host changes visible in guest; guest writes reach host with change events. Define single-writer SCM policy (browser git owns `.git`; MVP may mount `.git` read-only to guest) and ignore rules for `node_modules`/build artifacts |
| Persistence | OPFS writable disk for guest home/toolchain + ZCode read-only distro image | Reset command clears disk; optional snapshot opt-in (large) |
| Network / installs | `fetchRoutes` same-origin Alpine mirror; Wisp for general HTTPS | Offline default is a polished state with install guidance |
| Browser fallback | `checkSupport()` fails on old/non-JSPI browsers | Keep Pyodide / WebContainer / remote options; show actionable support message |

### 3.4 Hard boundary: full REH inside the browser VM is a spike, not MVP

Running VS Code Server (REH) inside unkernel is attractive (full remote
extension host + LSP + PTY with no external server) but not a drop-in:

- The VS Code Web client opens a WebSocket to a remote authority (`host:port`).
  A browser-hosted VM cannot accept an inbound socket from the page without a
  transport bridge; unkernel exposes vsock streams (`vm.vsock.listen/connect`,
  `vm.connect`, `vm.fetch`) and host port forwarding, not a browser-listening
  TCP port.
- Upstream REH binaries target glibc Linux x64/arm64; the guest is aarch64.
  An arm64 REH build would have to run under a glibc userland (e.g. Debian
  image) and be packaged into the ZCode runtime image.
- The workbench would need a custom `RemoteAuthorityResolver`/transport or a
  Service Worker/loopback shim mapping the remote protocol onto MessagePort/vsock
  frames, plus auth/connection-token handling inside the page. That is
  core-adjacent and must be proven before promising it.

**Decision:** MVP is an **execution backend** on the client FS (same model as
Pyodide/WebContainer), not in-browser REH. Time-box a spike (`WB15`) for the
full REH transport only after the backend ships.

### 3.5 Integration constraints

- **CSP / isolation:** current CSP already includes `wasm-unsafe-eval` and
  `worker-src 'self' blob:`; COI (`ZCODE_COI=1`) sets COOP `same-origin` +
  COEP `credentialless`. Verify wasm streaming compilation, worker creation, and
  SharedArrayBuffer under COEP `credentialless`; SMP (`cpus > 1`) requires
  cross-origin isolation and `worker: true` (test whether `credentialless` is
  enough or `require-corp` + CORP is needed). Serve kernel wasm/images/JS
  **same-origin** with cache-friendly immutable headers, not an unrelated CDN.
  - **POC (2026-12-26):** headless Chrome 159 with COOP `same-origin` + COEP
    `credentialless` + CORP `same-origin` passed `crossOriginIsolated`, SAB,
    JSPI, and `checkSupport()`; worker `cpus: 2` booted the base kernel in 198 ms
    and Alpine 3.24.4 in 205 ms (1.8–2.2 s total Chrome run). Firefox 153+ and
    Safari 27+ are still unverified and remain WB9 gates.
- **Extension host has no DOM:** like the WebContainer bridge, unkernel needs a
  page/window bridge for DOM-dependent pieces (OPFS/FileSystemAccess, worker
  creation, SharedArrayBuffer). Keep control API in a typed provider and bridge
  via BroadcastChannel/postMessage; confirm `worker: true` from the extension
  host and whether OPFS/9p works from the worker or needs a page worker.
- **Version pinning:** pin the exact unkernel package version; wrap all SDK calls
  in `zcode-runtime-unkernel` so API churn in `0.3.0-*` is contained. Record
  asset hashes/expected sizes; validate integrity; gate on ABI match.
- **Resources:** default to 1024 MiB guest memory (tune in spike; Node needs
  headroom), one VM per workspace, explicit stop/restart, visible memory/disk
  status. Warm on first Run/Terminal (or setting), not on every page load.
- **Guest architecture:** aarch64 only in practice; native x86-only binaries or
  prebuilt native modules fail. Pure JS/Node, Python, Go, arm64 Linux tools are
  the target. Document in runtime UI.
- **Workspace sync:** implement the 9p `Fs` adapter for stat/readdir/open/read/
  write/unlink/rename/mkdir/rmdir with faithful errors; trigger
  `zcode-browser-fs` change events; define policy for `.git`, `node_modules`,
  large binaries, and guest build outputs. Avoid sync loops between guest and
  editor; save-on-detach and reset flows.
- **Security:** guest code is untrusted local code sharing the browser origin;
  scope network/OPFS access; never mount host credentials/extension secrets into
  the guest; log redaction (M2) applies to runtime logs.

### 3.6 Browser runtime phases (`WB*`)

| ID | Work package | Deliverable / gate |
| --- | --- | --- |
| **WB9** | Feasibility spike + ZCode image pipeline | Pin unkernel version; build reproducible `zcode-alpine-node` image with pinned Node LTS + npm baked in (no first-run download); boot in a Worker under local CSP/COEP; verify JSPI matrix (Chrome 137+, Firefox 153+, Safari 27+); host kernel/image assets same-origin with Range; measure boot time/memory/image size |
| **WB10** | `zcode-runtime-unkernel` core provider | New web extension implementing `zcode-runtime-core`; `checkSupport()` gating; boot/status/stop; Run File/task exec (`vm.exec`); offline `node --version` and script run; fallback to existing runtimes with clear diagnostic; settings for memory/cpus/auto-start |
| **WB11** | Integrated terminal bridge | `vm.spawn()` PTY ↔ VS Code `Pseudoterminal`; resize/input/output/exit; terminal profile + command palette entry; detach/reattach policy on reload |
| **WB12** | OPFS workspace mount + data disk persistence | 9p custom `Fs` adapter over `zcode-opfs`; file-change events and save-on-detach; OPFS data disk for guest home/toolchain with reset command; `.git`/`node_modules` single-writer policy; workspace/file limits |
| **WB13** | Network policy + on-demand Python/Go installs | Same-origin `fetchRoutes` mirror for Alpine packages; `apk add python3` / `apk add go` UI flow persists in data disk; HTTPS package managers documented as needing Wisp; optional user-hosted Wisp via the ZCode connector or user-supplied URL (no shared Cloudflare Workers Wisp); `policyBackend` allowlists; error/offline UX |
| **WB14** | Runtime UX, tests, docs, observability | Status bar phases, notifications, command palette, settings; unit tests for Fs adapter/output streaming; Playwright/e2e in CI (at least image boot + `node -v` + file round-trip, gated by browser support); docs page + runtime doc; update `PLAN.md` |
| **WB15** | Spike only: full REH inside unkernel | Time-boxed: arm64 REH image, `vm.connect`/vsock transport, workbench remote transport shim; go/no-go memo. Not a shipped feature until proven |
| **WB16** | Open-any-Git-repo end-to-end | Harden number/ref/private-repo/PAT flow, SSRF-safe proxy redirects, size/quota errors, project persistence, submodule/LFS/SSH limits with remote fallback; handoff to unkernel (Node preinstalled; Python/Go offer) and reload restore; e2e clone → run `node` script → reload |

**Acceptance for browser runtime MVP (`WB9–WB12`):** on a supported desktop
browser, a user can open a repo in a browser workspace, run a shell command and
Run File in unkernel with Node available offline, edit files in the workbench
and see them in the guest, and persist workspace + toolchains after reload;
unsupported browsers fall back without breaking the editor; no secrets in URLs;
existing browser runtimes and remote attach keep passing.

---

## 4. Dissecting VS Code 1.151.1 for one-click remote backends (`SB*`)

### 4.1 What ZCode has today

| Piece | State / reuse |
| --- | --- |
| `packages/server` | Cookie login (`zcode_sess`), `CookieTokenBridge`, REH spawn (R3b), same-origin cookie→token HTTP/WS proxy, `/v1/exec`, `/v1/workspace/import` + export, git-proxy, static assets. Currently one REH child process bound to `127.0.0.1` with `--without-connection-token` behind the local proxy |
| `packages/orchestrator` | `Runtime`, `RuntimeHandle`, `RuntimeSpec`, `RuntimeType` interface only (`docker`/`firecracker`); implement Docker/local runtime for trusted single-tenant self-host |
| `packages/session-api` | Stub | Evolve into cookie-auth connector/self-hosted sandbox routes |
| `zcode-remote` | Tier 1 attach (save → sync → reload with `mode=remote`); execution-only via `/v1/exec` | Add "Connect server" (free, own-server) flow |
| Hosting | Cloudflare Pages + Worker + same-origin Pages Function; static workbench >25 MiB currently falls back to dogfood 1.91 (see §1.4) |

### 4.2 How the VS Code 1.151.1 web workbench actually works

Verified against upstream sources at tag `1.151.1`:

| Layer | Behaviour relevant to ZCode |
| --- | --- |
| Entrypoints | `src/vs/workbench/workbench.web.main.ts` registers the browser workbench services/contributions and imports `browser/web.main.ts`. `workbench.web.main.ts` is loaded by the standalone web page (`workbench.html`) inside an AMD loader with a product configuration overlay. |
| Bootstrap configuration | `web.main.ts` receives a config object: `productConfiguration`, `remoteAuthority`, `workspace`/`folderUri`, optional `workspaceProvider`, `connectionToken`, `serverBasePath`, `webSocketFactory`, resource provider. In browser mode (no `remoteAuthority`) it boots the local web workbench with IndexedDB-backed user data and the web extension host. |
| Remote resolution | `RemoteAuthorityResolverService` takes `remoteAuthority` (parsed as `host:port`, default 443/80) and resolves to `{ authority: { connectTo: new WebSocketRemoteConnection(host, port), connectionToken } }`. `RemoteAuthorities.rewrite(uri)` turns `vscode-remote://authority/path` resource URIs into HTTP(S) resource URLs for the authority with `?path=…&tkn=…`. |
| Remote transport | `BrowserSocketFactory.connect({host, port}, path, query)` opens `ws(s)://host:port${path}?${query}&skipWebSocketFrames=false` (no extra path segment; authority is host:port). The first frames carry VS Code's `PersistentProtocol` handshake (management + remote extension host share the WebSocket endpoint, keyed by reconnection tokens); `msg1.auth` is checked against the connection token when mandatory. Query can include `reconnectionToken`, `reconnection=true`, `skipWebSocketFrames`. |
| Connection token in web | `web.main.ts` reads connection token from workbench options or cookie `vscode-tkn`. Upstream `WebClientServer._handleRoot` also supports `?tkn=`: it sets cookie `vscode-tkn` (`SameSite=Lax`, 1 week) and 302-redirects to a clean URL. ZCode's invariant forbids the browser URL/token exposure; our gateway/cookie bridge keeps the REH token server-side instead. |
| Browser extension host | `BrowserExtensionService` runs web-capable extensions in `WebWorkerExtensionHost` inside the same-origin helper iframe `webWorkerExtensionHostIframe.html`. The iframe validates `parentOrigin`/hostname and bootstraps a Blob worker that creates the actual worker (with nested worker support); web extensions have **no Node API, no DOM, and no process spawning**. Browser terminals require an extension `Pseudoterminal` (`ExtensionTerminalOptions`), which is exactly how WebContainer/Pyodide (and `WB11`) work. |
| Workspace FS / user data | Browser mode registers browser FS providers (`zcode-opfs` for ZCode), IndexedDB user data (`IndexedDBFileSystemProvider`), and a fetch FS provider for http(s). Workspace/folder identity and storage live in IndexedDB. |
| Remote extension host | With a `remoteAuthority`, the workbench connects over the WebSocket to the server: management connection + remote EH; workspace extensions (`extensionKind.workspace`) execute on the server with full Node APIs, giving terminals/tasks/debug/native LSP/system git and remote filesystem (`vscode-remote://`). Local web extensions still run in the web worker. |
| Webviews / resources | Server-side resources are fetched via `/vscode-remote-resource?path=…` (origin-checked CORS) or `/web-extension-resource/…`; webviews load extension resources from the server origin (or local webview origin). This matters for gateway routing and same-origin/COEP headers. |

### 4.3 How the VS Code 1.151.1 server (REH) actually works

| Layer | Behaviour relevant to ZCode |
| --- | --- |
| Entry & CLI | `out/server-main.js` (`server.main.ts`) parses args: `--host`, `--port` (or `--socket-path`), `--server-base-path`, `--connection-token` / `--without-connection-token`, `--server-data-dir`, `--default-workspace`, `--accept-server-license-terms`, `--enable-remote-auto-shutdown`, `--disable-websocket-compression`, `--print-ip-address`. It creates `RemoteExtensionHostAgentServer` and (for web builds) `WebClientServer`. |
| HTTP routes | All requests are GET. `/version` and `/delay-shutdown` are handled before token validation; everything else requires the connection token (`?tkn=`, cookie or header depending on `httpRequestHasValidConnectionToken`). `GET /vscode-remote-resource?path=…` serves files/fonts/images from server extensions/workspace with origin checks; `WebClientServer` adds `/` (workbench HTML), `/static/*`, `/web-extension-resource/*`, `/callback`, `/resources/server/manifest.json`. |
| Embedded web UI | When the server build has web client bits, `/` renders the workbench HTML, deriving `remoteAuthority` from `x-original-host` / `x-forwarded-host` / `Host` (plus `x-forwarded-port`), injecting product config and extension gallery URLs. This is an alternative to ZCode's static workbench; ZCode uses the static owned workbench on Cloudflare and points `remoteAuthority` at the backend gateway. |
| WebSocket endpoint | `server.on('upgrade')` accepts WS on any path and uses `handleUpgrade` → `upgradeToISocket` → `_handleWebSocketConnection`; no separate `/ws` route. Token validation happens in the protocol handshake (`msg1.auth`) when `ServerConnectionTokenType.Mandatory`; with `--without-connection-token` it accepts (`ServerConnectionTokenType.None`) only if secured by another layer. Reconnection tokens are UUID query args managed by the client; one management and multiple EH connections can share streams. |
| Tokenless local mode | ZCode currently launches REH loopback-only with `--without-connection-token` and enforces its own `zcode_sess` HttpOnly cookie in `packages/server/src/reh/proxy.ts`; the browser never sees a REH token. For remote connectors/connected hosts, keep REH on a private path (loopback or host-internal) and let the gateway/connector inject a mandatory token or keep the same trusted-proxy model. |
| Tunnels / Agent Host | Upstream includes dev-tunnels packages (`@microsoft/dev-tunnels-*`) and Agent Host (AHP). Neither is required: ZCode should own its gateway and use Cloudflare Tunnel or a ZCode connector rather than depending on Microsoft's relay/account. AHP is separate from REH. |

### 4.4 Implications for ZCode's one-click backend

1. The browser workbench only needs a **workbench config** (`remoteAuthority`,
   workspace URI) plus a reachable authenticated WebSocket + HTTP resource
   endpoint. It does not need to load the server's `/` web client.
2. The gateway must terminate browser TLS on a **ZCode-controlled origin** and
   proxy both:
   - HTTP resource requests (`/vscode-remote-resource`, `/web-extension-resource`,
     `/static/*`, `/version`, extension gallery), and
   - WebSocket upgrades (`ws(s)` on the authority root) carrying
     `PersistentProtocol` frames.
   The gateway authenticates the browser with HttpOnly same-origin cookies and
   injects/keeps the REH connection token only on the upstream hop (as today).
3. **Same-origin cookie path is required**: cookies must stay host-only on the
   ZCode origin; do not set `Domain=` to share them with user-run backends, and
   do not put tokens/connection secrets in URLs. For MVP, route **one active
   backend per browser session** through the gateway; multi-backend routing
   (per-sandbox subdomain or gateway authority) is an explicit decision in
   `SB4`.
4. **Workspace sync stays ZCode's**: before attach, import the OPFS workspace
   via WS1–WS3/files-v1 (or clone the repo server-side with a PAT passed in an
   authenticated body, never URL); on detach, export changed files back.
5. **Tunnel/connector constraints**: outbound-only from the backend; verify
   WebSocket proxying, header rewriting, large frames and reconnection through
   the chosen Cloudflare path. Cloudflare Workers cannot accept long-lived raw
   TCP, so the connector either terminates in a Worker/Durable Object (WS over
   DO) or uses `cloudflared` with a public hostname behind the gateway.

### 4.5 One-click backend architecture on Cloudflare (free tiers only)

| Tier | Availability | How it works | Cost |
| --- | --- | --- | --- |
| **A. Browser only** | Everyone | Static owned workbench + `/git-proxy` on Cloudflare; unkernel runtime entirely in browser. No backend. | Cloudflare Free |
| **B. Connect your server (one-click attach)** | Everyone with any always-on machine (laptop/NAS/home VM/VPS) | User clicks **Connect remote server** → gateway creates one-time enrollment (POST body, short TTL) → user runs shown command or opens local ZCode app which starts REH (pinned 1.151.1, Linux x64/arm64) + connector. Connector runs outbound-only: either (b1) ZCode connector over WSS to a Worker/Durable Object gateway (preferred, no Cloudflare account/domain for user), or (b2) `cloudflared` tunnel with gateway/Worker routing. Gateway marks host online; UI loads remote workspace; browser→gateway WS/HTTP auth via `zcode_sess`; gateway/connector injects REH token on last hop; existing files-v1 sync seeds workspace. Revoke in UI disconnects connector. | Cloudflare Free (within Workers Free 100k req/day, DO WebSocket quotas; user supplies machine/electricity/bandwidth). One active host per user for MVP |

**Product shape:** ship **A + B** on free Cloudflare so "open any repo and run
locally" and "connect my server in one click" work with no bill. There is **no
managed cloud workspace tier**: Workers Paid / Cloudflare Containers are paid
and out of scope. Be explicit in UI copy: Cloudflare free tier cannot host a
managed backend; one-click remote connects a server you own.

**Free-tier realities to design around (`SB9`):**
- Worker Free: 10 ms CPU per request, 128 MB memory, 100k requests/day, 6
  simultaneous outgoing connections waiting for headers, 100 MB request body on
  free zones. Gateway logic must be small; long-lived WebSocket proxying via a
  Worker/DO counts one upgrade request + DO WebSocket messages at 20:1 billing.
- Durable Objects Free: SQLite backend only, 100k requests/day, 5M rows
  read/day, 100k rows written/day; use SQLite sparingly (do not write a row per
  WS frame). WebSocket hibernation is strong for idle connections.
- `cloudflared` tunnels require user-side compute and, for a custom hostname,
  a Cloudflare zone/tunnel setup; a built-in connector avoids that dependency.

### 4.6 Control-plane API and flows

**Same-origin, cookie-authenticated API** (no tokens in URLs; CSRF/origin checks
on state-changing routes; per-user ownership and rate limits):

```http
POST   /v1/connectors/enrollment    create one-time enrollment {deviceName?} → {enrollmentId, code?, command} (code in body only)
GET    /v1/connectors               list user's connected/offline servers + health
DELETE /v1/connectors/:id           revoke/remove server registration
POST   /v1/sandboxes                create sandbox on a connected self-hosted Docker runtime (local/self-host only; no cloud provisioning)
GET    /v1/sandboxes                list caller's sandboxes + status
GET    /v1/sandboxes/:id            status / non-secret connection metadata
POST   /v1/sandboxes/:id/stop
POST   /v1/sandboxes/:id/start
DELETE /v1/sandboxes/:id            destroy + clean volume
POST   /v1/sandboxes/:id/exec       optional lightweight exec (reuse RA3 shape)
POST   /v1/remote/attach            issue short-lived attach session for one backend (same-origin only)
```

**Connect-own-server flow (the only remote flow):**

1. User clicks **Connect remote server** in the browser IDE. Gateway
   authenticates the session cookie, creates a one-time enrollment with TTL
   (e.g. 10 minutes), and displays a command/script per OS. The enrollment secret
   is delivered in the POST response/body, never a URL query; redact it from
   logs and shell history where possible (prompt/stdin or stdin pipe is better
   than `--code`).
2. User runs ZCode server bundle on own machine (`zcode-server connect`):
   downloads/verifies pinned REH artifact for its platform, starts REH bound to
   loopback (or private container network), opens the connector/tunnel outbound
   with device credentials, registers health.
3. Gateway stores enrollment as a connector record (per user); browser polls
   `GET /v1/connectors` and flips to online.
4. User opens a remote workspace: browser requests `/v1/remote/attach`; gateway
   sets up the session route; workbench config uses the ZCode gateway origin as
   `remoteAuthority` (or gateway authority host) so the browser only talks to
   the gateway. WS upgrade + HTTP resources are proxied to the connector; the
   gateway/connector validates the session cookie, strips any client token
   params, and injects/keeps the REH connection token only on the last hop
   (loopback/container).
5. Workspace sync: import OPFS project via files-v1 or clone repo on backend
   (PAT via authenticated body). On detach export changed files; disconnect
   revokes connector.

No hosted/managed provisioning flow is planned (free infrastructure only).

### 4.7 Routing and isolation decisions

- **Single active backend per browser session** can reuse the existing
  same-origin gateway/REH proxy path (`/` static + WS upgrade + resource
  paths routed by the gateway). **Multiple concurrent backends per user** need
  per-backend routing: either a subdomain per backend with its own host-scoped
  cookie login, or a path/query-free gateway keyed by cookie/session. Do not
  share a `Domain=` cookie with user-controlled backends. Decide in `SB4`.
- **Isolation:** untrusted multi-tenant code must run in microVMs
  (Firecracker/Kata) or an equivalent verified boundary, not shared Docker
  (KD10). Docker path is acceptable only for trusted single-tenant self-hosting
  on the user's connected machine. Each sandbox gets its own network namespace,
  workspace volume, CPU/memory/disk/pids quotas, no host mounts or credentials;
  default egress deny/allowlist with explicit opt-in for package registries.
- **Lifecycle:** enforce quotas at create time, idle TTL auto-stop, max TTL,
  orphan reaping on restart, audit logs/metadata (secrets redacted), and
  idempotent destroy/cleanup.
- **Images:** build pinned REH images matching the ZCode pin (Node runtime, git
  if needed, common LSPs optional) per platform; never bake tokens; version
  image digest in backend metadata; CI builds and signs artifacts.
- **Cloudflare edge:** Worker/DO gateway and static assets live on Cloudflare;
  connected-host compute is reachable only through the outbound connector/
  tunnel, never via unauthenticated direct ports. Document same-site gateway/
  DNS/TLS setup and cookie domain constraints.

### 4.8 Sandbox / remote backend phases (`SB*`)

| ID | Work package | Deliverable / gate |
| --- | --- | --- |
| **SB1** | Control-plane spec + local Docker runtime | Finalize API/ownership/TTL/quota model; implement Docker `Runtime` in `orchestrator` (create/start/stop/destroy/status, volume, labels for cleanup); unit/integration tests with mocks + local Docker |
| **SB2** | Authenticated `/v1/sandboxes` + `/v1/connectors` routes | Wire `session-api`/`server`: cookie auth + CSRF/origin checks, per-user ownership, rate limits, error shapes; enrollment codes in bodies only; no secrets in URLs/logs; integration tests |
| **SB3** | Provision REH + workspace sync | Pinned 1.151.1 REH image; spawn with connection token via env/args; seed from OPFS/files-v1 or repo; export back on detach; wire `zcode-remote` create/attach UX |
| **SB4** | Gateway attach + routing | Single-backend same-origin attach end-to-end (HTTP resources + WS via gateway); decide/implement multi-backend routing (subdomain vs cookie-routed gateway authority); e2e create → attach → terminal/edit → stop → destroy |
| **SB5** | Lifecycle hardening + quotas | Idle TTL, max TTL, orphan reaping, quotas, egress policy/allowlist, cleanup idempotency, metrics/logs hooks (align H5) |
| **SB6** | MicroVM runtime for untrusted multi-tenant | Implement Firecracker/Kata or equivalent `Runtime`; snapshot/restore if useful; verify isolation boundary; keep Docker restricted to trusted single-tenant |
| **SB7** | Deployment docs + CI | Local/Docker compose runbook, gateway DNS/TLS/cookie config, image build pipeline, e2e job; update `PLAN.md`, hosting docs; OIDC/billing remain deferred (P2/P4) |
| **SB8** | Cloudflare Containers managed runtime (paid) | **Retired — out of scope**: requires Workers Paid ($5/mo min); no paid compute under the free-infrastructure decision |
| **SB9** | Free connect-own-server transport | Prototype/choose (a) ZCode connector over WSS terminated by Worker/Durable Object or (b) `cloudflared` tunnel + gateway; verify WS/HTTP proxying, quotas, reconnection, device credential revocation, installer script for Linux x64/arm64 (+docker option); no inbound ports; no secrets in URLs |
| **SB10** | One-click remote UX + e2e | "Connect server" wizard, enrollment/online status, auto-attach reload, disconnect/revoke lifecycle, Playwright/e2e for connector path; docs |

**Acceptance for connect-own-server (`SB1–SB5`, `SB7`, `SB9–SB10`):**
an authenticated user can connect their own server via one click/command, edit/
run in it through the browser workbench (terminal/files/remote EH), stop it,
reconnect, and revoke it; destroying/revoking leaves no dangling routes or
secrets; same-origin cookie auth works without URL secrets; Docker path is
clearly labeled trusted single-tenant; all hosting/control-plane traffic fits
free Cloudflare quotas.

---

## 5. Sequencing and dependencies

1. **Decisions resolved (2026-12-25):** Cloudflare free infrastructure only;
   split owned web bundle under 25 MiB (`OQ13`); free connect-own-server only
   (`OQ16`); unkernel code can live in the same public repo under a nested dir
   with its own license (no license review gate, `OQ14`); full in-browser REH is
   a spike only (`OQ15`); bake pinned Node LTS into the ZCode image with
   Python/Go on demand (`OQ17`). Wisp (if used) runs on the user's connected
   machine, not Cloudflare Workers. Only `OQ18` (whether Alpine mirror alone is
   enough / Wisp UX) stays open.
2. **Upgrade (`UP1 → UP4`, then `UP5`):** exact Node 24.22.3 + pnpm 12.26.0 →
   bump to `1.151.1` → adapt build/staging scripts → heavy CI rebuild + existing
   e2e gates → split owned bundle so every file is <25 MiB on Cloudflare Static
   Assets; fail-closed deploy; no silent 1.91 fallback. Do not mix feature work
   into the pin-bump PR.
3. **Open-any-repo + browser runtime (`WB9 → WB14`, `WB16`):** build the ZCode
   Alpine image with pinned Node LTS baked in → `zcode-runtime-unkernel`
   provider → PTY + OPFS 9p mount/data disk → Python/Go on demand via same-origin
   Alpine mirror (+ optional Wisp per `OQ18`) → UX/tests/docs + arbitrary-repo
   e2e. `WB15` (full REH in browser) is a time-boxed spike and does not block
   MVP. `WB16` starts once git-proxy hardening is scoped.
4. **Remote backend (`SB1–SB5`, `SB7`, `SB9–SB10`):** Docker/control plane →
   cookie-auth API → REH + workspace sync + attach → e2e/routing/lifecycle; free
   one-click connects a user-owned server through a Cloudflare gateway/connector
   (`SB9`) or `cloudflared`. `SB8` (paid Containers) is retired; `SB6` microVM
   still gates any untrusted multi-tenant launch. Can proceed in parallel with
   `WB*`; `SB3` depends on the UP2 REH pin.

Suggested first session: `UP1` + `UP2` + write the `UP5` decision note; run
`WB9` spike (Node-baked image + JSPI + COEP) and `SB9` transport spike in
parallel.

---

## 6. Risks and open questions

| # | Risk / question | Impact | Mitigation / needed decision |
| --- | --- | --- | --- |
| R1 | 22-minor single jump breaks build/quilt/CI | Blocks release | Dedicated bump change set; drop obsolete patch 0002; smallest patch set; rely on heavy CI + e2e gates |
| R2 | Cloudflare 25 MiB/file limit forces dogfood 1.91 | Production mismatch/security | `UP5`: split bundle so every file is <25 MiB (chosen); fail-closed deploy; never silently downgrade |
| R12 | Cloudflare free-tier limits/terms shift (100k req/day, 10 ms CPU, DO/WS quotas, 25 MiB) | Hosting throttles or features disappear | Keep static workbench portable; fail-closed checks; document quotas; monitor usage; free infrastructure only |
| R13 | Workers Free runtime cannot host long-lived heavy gateway/tunnel traffic; 10 ms CPU, 128 MB, 6 pending outbound connections, DO WS message request quota | One-click connector/gateway unreliable or hits daily limits | Keep gateway logic minimal/stateless where possible; use DO hibernation/SQLite sparingly; prototype in `SB9`; support `cloudflared` fallback; clearly scope free tier |
| R14 | `unkernel` `0.3.0-*` pre-release API churn + worker mode experimental | Rework/breakage | Pin exact version, wrap in `zcode-runtime-unkernel`, test browser matrix, keep existing runtimes as fallback |
| R15 | JSPI/browser floor excludes older browsers | Feature unavailable | Clear feature detection + status; fallback to WebContainer/Pyodide/remote; document supported browser versions |
| R16 | unkernel lives in the same public repo under a nested dir (carrying its own license); pre-release package/ABI churn | Integration drift | Pin exact version + ABI; isolate behind `zcode-runtime-unkernel`; validate asset hashes at boot; no license review gate (owner decision) |
| R17 | No free Cloudflare compute for REH | Managed cloud backend impossible on free tier | Free one-click connects the user's own machine only (`SB9`); no managed tier; explicit UI copy |
| R18 | Baked Node image size/boot/memory; guest aarch64/glibc limits; Node adds guest RAM | Slow startup, unsupported native modules | Measure in `WB9`; preinstall only Node+core, install Python/Go via APK on data disk; memory caps/one VM per workspace; document arm64 limits |
| R19 | Browser package installs (npm/pip/go modules) need HTTPS/Wisp; Wisp limits (no half-close/DNS quirks, no IPv6, no inbound) | Broken offline/installs | Offline-first base; same-origin Alpine mirror via `fetchRoutes` for Python/Go; optional Wisp on user's connected machine (or user-supplied URL); no shared Cloudflare Workers Wisp; clear UX when unavailable |
| R20 | Arbitrary repo limits (SSH, submodules, LFS, giant monorepos, OPFS quota, SSRF via git-proxy) | "Open any repo" not universal | Harden proxy redirects/auth redaction; shallow clones + clear quota errors; document unsupported SSH/submodule/LFS with remote-backend fallback; `WB16` acceptance matrix |
| R21 | Full REH in-browser transport unknown | Scope creep | Keep as `WB15` spike; MVP is execution backend on OPFS |
| R22 | Docker escape / untrusted code in multi-tenant | Security | KD10: microVM (`SB6`) before untrusted multi-tenant; single-tenant trusted Docker only; quotas/egress/cleanup |
| R23 | Multi-backend same-origin cookie routing conflict | Architecture conflict | Decide gateway/subdomain strategy in `SB4`; keep cookies host-only; never share Domain cookies with user backends; no secrets in URLs |
| R24 | Connector enrollment secret leakage / user machine security | Account/backend compromise | Short TTL single-use enrollment in POST body, device creds hashed at rest, redact logs, revoke UI, outbound-only connector, verify backend URL allowlist; document local server hardening |
| R26 | Upstream REH CLI/protocol changes between 1.129 and 1.151 | Gateway breakage | Revalidate dissection assumptions and existing proxy/e2e after UP2/UP3; pin REH image per release; gateway integration tests |

**Decisions (resolved 2026-12-25; `OQ18` open)**

| # | Question | Resolution |
| --- | --- | --- |
| OQ12 | Bump straight to `1.151.1`, or step through intermediates? | **Resolved:** single bump to `1.151.1` (`UP2`); verified latest stable |
| OQ13 | Cloudflare-only owned web >25 MiB: bundle split or R2+Worker? | **Resolved:** split bundle so every file is <25 MiB (`UP5`); no R2 proxy; fail-closed deploy |
| OQ14 | unkernel GPL/license terms and repo placement? | **Resolved:** unkernel code can live in the same public repo under a nested dir carrying its own license (or separate repo); license/attribution is not a review gate (owner) |
| OQ15 | Is full in-browser REH a requirement? | **Resolved:** spike only (`WB15`); MVP is the unkernel execution backend on OPFS |
| OQ16 | Free tier has no Cloudflare compute for REH: connect-own-server, paid Containers, or both? | **Resolved:** free connect-own-server only (`SB9`); paid Workers Paid Containers (`SB8`) retired; free infrastructure only |
| OQ17 | What is baked into the ZCode unkernel image vs installed on demand? | **Resolved:** bake pinned Node LTS + npm into the Alpine image (Node is part of the runtime); install Python 3/Go on demand to the OPFS data disk |
| OQ18 | **Open** — Are Alpine-mirror installs enough for Python/Go MVP? Which HTTPS package-manager path on free infra? | MVP: Alpine `apk` via same-origin `fetchRoutes` mirror; `npm`/`pip`/Go modules need a Wisp relay (or remote backend). Wisp hosting: optional Wisp on the user's connected machine via the ZCode connector (or a user-supplied self-hosted URL); **not** a shared Cloudflare Workers relay |

---

## 7. References

- Upstream `microsoft/vscode@1.151.1` (`5333c1dd678257d8b3d71cbd683e0923ad2d3d0d`)
  sources inspected 2026-12-25: `package.json` (pnpm 12.26.0, exact Node
  preinstall), `src/vs/workbench/workbench.web.main.ts`,
  `src/vs/workbench/browser/web.main.ts`,
  `src/vs/platform/remote/browser/remoteAuthorityResolverService.ts`,
  `src/vs/platform/remote/browser/browserSocketFactory.ts`,
  `src/vs/base/common/network.ts`, `src/vs/workbench/services/extensions/browser/extensionService.ts`,
  `src/vs/workbench/services/extensions/worker/webWorkerExtensionHostIframe.html`,
  `src/vs/server/node/server.main.ts`,
  `src/vs/server/node/remoteExtensionHostAgentServer.ts`,
  `src/vs/server/node/webClientServer.ts`,
  `src/vs/server/node/serverEnvironmentService.ts`,
  `src/vs/server/node/remoteExtensionHostAgentCli.ts`,
  `src/vs/workbench/api/common/extHostTerminalService.ts`.
- Release notes extracted from code.visualstudio.com for 1.130–1.151 (local
  research artifacts, 2026-12-25); upstream `build/gulpfile.ts`,
  `build/gulpfile.vscode.web.ts`, `build/gulpfile.reh.ts`, `build/lib/*`,
  `remote/web/package.json`, `.nvmrc`; tags/releases verified 2026-12-25
  (`1.151.1` is latest stable).
- unkernel README, `guest/README.md`, web docs (`web/.agents/web.md`,
  `web/src/net.ts`, `web/src/apk.ts`, `web/src/apps/runtimes/node.ts`,
  `web/src/apps/runtimes/python.ts`, `web/src/apps/tools/go.ts`), SDK docs
  (`docs/1.sdk/4.network.md`, `docs/1.sdk/15.worker.md`), and npm metadata
  (`pithings/unkernel`, version `0.3.0-261211-8c60aa6`) read 2026-12-25.
  Completed lightweight POCs on 2026-12-26 (direct kernel, Chrome COOP/COEP
  worker, Alpine `nodejs`/`npm`/`python3`/`go` installs, Wisp loopback, static
  boundary) are recorded in the
  [execution plan](./plan-vscode-1.151-browser-runtimes-execution.md).
- Wisp server implementations checked 2026-12-25:
  `@mercuryworkshop/wisp-js` (maintained Node server + CLI, replaces
  deprecated `wisp-server-node`), `theogbob/finalwisp` (Rust static binary),
  `MercuryWorkshop/wisp-server-workers` (Cloudflare Workers; caps at 6 streams
  and explicitly only for small API clients), and `Quartinal/wisp-server-fast`
  / `civilnetwork-dev/Civil` (Rust native server + Zig client; no maintained
  Zig server found).
- Cloudflare docs checked 2026-12-25: Workers limits/pricing (Free: 100k
  req/day, 10 ms CPU, 128 MB, 6 pending outgoing connections; static assets
  free/unlimited), Workers TCP sockets (`connect()`), Workers Paid / Containers
  (paid only — out of scope under the free-infra decision), Durable Objects
  pricing (Free plan SQLite backend, 100k req/day, WebSocket billing 20:1),
  Pages/Workers static asset 25 MiB/file limit, R2 free tier (not chosen for
  assets).
- [`docs/vscode-pin.md`](./vscode-pin.md) · [`docs/building-vscode.md`](./building-vscode.md)
  · [`docs/vscode-web.md`](./vscode-web.md) · [`docs/hosting-production.md`](./hosting-production.md)
  · [`deploy/cloudflare/README.md`](../deploy/cloudflare/README.md)
- [`docs/adr/0001-server-agnostic-ide.md`](./adr/0001-server-agnostic-ide.md)
  · [`docs/adr/0002-browser-remote-workspace-sync.md`](./adr/0002-browser-remote-workspace-sync.md)
  · [`docs/plan-server-agnostic-ide.md`](./plan-server-agnostic-ide.md)
- [`docs/plan-vscode-1.151-browser-runtimes-execution.md`](./plan-vscode-1.151-browser-runtimes-execution.md)
  — measured lightweight POCs (2026-12-25/26), package briefs, gates, and
  copy-paste handoff prompts.
- Existing runtime/remote docs: [`docs/webcontainers-node.md`](./webcontainers-node.md),
  [`docs/reh-cookie-proxy.md`](./reh-cookie-proxy.md), [`docs/ra3-execution-only-remote.md`](./ra3-execution-only-remote.md).
