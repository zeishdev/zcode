# browser spike report — ZCode unkernel image + JSPI/COEP browser feasibility

**Package:** browser runtime spike (execution plan §3 browser runtime spike / brief §6.3) · **Branch:** `wave0-wb9-image-jspi-spike`
**Gate verdict: PASS** — offline rebuilt image boots in a Chrome worker with
2 CPUs; Node/npm/JS run with guest network disabled; every served file is
within Cloudflare's 26,214,400 B cap (target ≤ 20 MiB met); browser matrix
recorded honestly (Chrome measured, Firefox/Safari unverified with exact
blockers below); build is reproducible byte-for-byte.

## Discrepancies from the brief (noted, execution plan governed)

- The brief assumes `docs/plan-vscode-1.151-browser-runtimes{,-execution}.md`
  and PLAN §4.8 exist on `origin/main`. They did not (main at `4c31290`):
  the plans existed only in checkpoint commit `5c1d0bd`, from which §6.3 /
  §3-browser runtime spike were followed literally. Both plan documents now
  land verbatim on this branch and PLAN.md §4.8 carries the plan intro; the
  executed tracker row for this spike remains in §4.6 below.
- Execution plan §3 step 2 says remove/override `/usr/lib/kw/bin/{node,npm}`
  shims. Measured: those files are supplied by the unkernel **base** overlay
  at boot and win over image contents (our image symlinks
  `/usr/lib/kw/bin/node -> /usr/bin/node` were shadowed at runtime). The
  enforceable half holds and is proven below: baked `/usr/bin/node` precedes
  the shim directory on PATH, so normal `node`/`npm`/`npx` never reach the
  shim and never download. Explicitly invoking `/usr/lib/kw/bin/node` still
  reaches the upstream shim (offline it exits 127). follow-up runtime package must not invoke it.

## Deliverables (this branch)

| Path | What |
| --- | --- |
| `scripts/unkernel/build-image.sh` | Host entry: fetch+verify pinned inputs, build in docker (or native Linux arm64), chunk, manifest |
| `scripts/unkernel/build-in-container.sh` | Rootfs assembly + EROFS + KWDISTRO header + fsck |
| `scripts/unkernel/chunk-image.mjs` | Split EROFS into 16 MiB chunks + `chunks.json` |
| `scripts/unkernel/write-manifest.mjs` | `asset-manifest.json` (hashes/sizes; fails if a served file > cap) |
| `scripts/unkernel/serve-spike.mjs` / `spike.html` / `run-spike.mjs` | Same-origin COI+Range server, browser checks, headless-Chrome CDP runner |
| `docs/unkernel-runtime.md` | Runtime design follow-up runtime package builds on |

Build output goes to gitignored `dist-unkernel/` (reproducible; never commit
the image or chunks).

## Pinned inputs (all sha256-verified at build, fail-closed)

```
unkernel npm tarball   0.3.0-261211-8c60aa6   6,588,404 B  8171889657a74a951d824f1bc9ab8b0347b3f124aa313a3cf4f6acd64ec75a74
unkernel repo tarball  v0.3.0-261211-8c60aa6  5,212,305 B  bbec7ed354eb655df564c8717d394f232b498418c8236e01daa843d399c40e15
alpine minirootfs      3.24.4 aarch64         (tarball)    4b14c18f7e90a063b61462ea1462a5732c154bf6adad594974fe6487cd98a8de
doas                   6.8.2-r8.apk                          7d35ce1a0a76de43f7621e2099e45bfd83e6d8cf667db657633ab1f374d05f72
doas-sudo-shim         0.2.0-r0.apk                          731e5a2b9e564c66c10fa98f5db2dc8f8c55ae31017ec5068744d31116691822
```

unkernel license: `MIT AND GPL-2.0-only` (package.json `license`); the
image stages unkernel's own `guest/distro/alpine/rootfs/` files (GPL-2.0-or-later
headers stripped as upstream's `install_tree` does). ABI 7 per the release
`distros.json`; engines `node >=24.20`. Upstream alpine image for reference:
`alpine.erofs` 4,046,848 B sha256 `562fe5903b78ff621cb06ba89c16a07a62eb951fbbad3a2873975a09541c28bc`.

## The image

Alpine 3.24.4 aarch64 minirootfs + `nodejs=24.24.0-r0` +
`nodejs-libs=24.24.0-r0` + `npm=11.12.1-r0` baked in (main+community at
install time; the shipped `/etc/apk/repositories` keeps upstream's lazy
layout: main only, community line in `/etc/kw-apk-lazy` for WB13 on-demand
installs) + pinned doas/sudo-shim + upstream alpine staging tree (inittab,
kw-apk helpers, profile.d) + `user` (uid 1000, wheel/audio/video/input/users,
passwordless doas) + `/usr/lib/kw-distro` = `zcodealpine` +
`/usr/lib/kw-image` = `zcodealpine-3.24.4-52135f14cb5733a1`. Python/Go are
**not** baked (on demand, WB13). No first-run Node download path is used:
chroot smoke at build and guest boots below both resolve `/usr/bin/node`.

EROFS: `mkfs.erofs -zlz4hc,level=12 -C131072 -Efragments -L kwroot -U <uuid from image id> -T 0 --all-time`,
2648 inodes, staged tree 132.5 MiB. KWDISTRO header written into the first
1024 bytes (version 1, length 128, size, prefetch 0 — chunk-served, no
boot-set ordering), then re-fscked.

```
image id: zcodealpine-3.24.4-52135f14cb5733a1
uuid: 965fd4eb-d348-443f-8df0-a4486e958c43
zcodealpine.erofs  57,708,544 B  sha256=2d3c2658cab59227125696a296096b8ea6a1a23de26d3f86b8ee191df7a47707
FSCK_OK
header written: size=57708544 distro=zcodealpine image=zcodealpine-3.24.4-52135f14cb5733a1
FSCK_AFTER_HEADER_OK
```

**Compressor measurement:** deflate level 9 produced a smaller image
(49,209,344 B) but the guest read data back corrupt (`cat /etc/os-release`
exit 1, `node` exit 127) — rejected. Alpine's erofs-utils 1.9.1 has no zstd
(only lz4/lz4hc/deflate); upstream's patched build uses zstd — a future
size optimization, not needed for the gate. LZ4HC is the shipped choice.

**Size gate:** the single EROFS (57,708,544 B) exceeds the 26,214,400 B
cap, so it is never served whole (single-file serving below is a
spike-only baseline). Served form is 4 chunks × 16 MiB:

```
zcodealpine.erofs.000  offset=0         size=16777216  sha256=a44b4bc0123507d5…
zcodealpine.erofs.001  offset=16777216  size=16777216  sha256=89628302f0767809…
zcodealpine.erofs.002  offset=33554432  size=16777216  sha256=dfbd64cae37ba26a…
zcodealpine.erofs.003  offset=50331648  size=7376896   sha256=73ac69620628df7a…
```

Verified after the final build: `cat chunks… | sha256sum` equals the image
hash `2d3c2658…4707`; `find dist-unkernel/out/chunks dist-unkernel/unkernel/dist -type f -size +26214400c`
prints nothing; no chunk exceeds 20 MiB. Largest unkernel asset:
`unkernel.wasm` 13,346,400 B. Manifest checks 18 served files, all within cap.

**Reproducibility:** two consecutive `build-image.sh` runs produced
identical tree manifest, image bytes and asset manifest
(`TREE_IDENTICAL / IMAGE_IDENTICAL / MANIFEST_IDENTICAL`). Getting there
required normalizing build-volatile files before hashing: shadow
last-change day, truncated `/var/log/*`, and removal of
`tmp/node-compile-cache/*` + `/root/.npm` left by the chroot smoke run
(the only varying paths — 69 files — across the two pre-fix builds).

## Offline Node evidence (final image, direct Node boot, no guest network)

`createKernel({ distro })` with no `net` option — the guest has no network
device at all. Boot 41 ms; `checkSupport` ok (wasm/bigint/jspi/memory64).

```
kw-distro        zcodealpine
node --version   v24.24.0   (70 ms)
npm --version    11.12.1    (2121 ms cold)
npx --version    11.12.1
command -v       /usr/bin/node, /usr/bin/npm, /usr/bin/npx
js file write+run  browser-spike-file-ok 42
~/.local/bin     absent (no shim install)
sudo -n true     exit 0 (user via doas)
explicit /usr/lib/kw/bin/node --version
                 exit 127: "node: not installed yet, and installing it needs a network (this machine has none)"
block reads      272 reads, 30,302,208 B read from the image
```

Binaries in image: `/usr/bin/node` 49,169,792 B, `/usr/lib/libnode.so.137`
50,087,224 B, `npm` 11.12.1-r0 (7686 KiB installed), nodejs 46 MiB +
nodejs-libs 47 MiB installed (`apk info -s` in guest). Negative control:
upstream alpine image, same offline boot, `node --version` exits 127 with
the shim message above — the failure our baked image removes.

## Browser evidence (real Chrome, headless via CDP)

Google Chrome **159.0.8154.113** headless (UA
`HeadlessChrome/159.0.0.0`), macOS 27.2.1, page served same-origin with
`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: credentialless`,
`Cross-Origin-Resource-Policy: same-origin`, Range support, immutable
caching for assets (`scripts/unkernel/serve-spike.mjs`). No guest network
in any boot (`net` never passed).

Isolation/JSPI pre-checks, all true:

```
crossOriginIsolated: true
typeof SharedArrayBuffer: "function"
typeof WebAssembly.Suspending: "function"
typeof WebAssembly.promising: "function"
checkSupport(): {ok:true, wasm:true, bigint:true, jspi:true, memory64:true} in 1–4 ms
Range probe: GET /distros/zcodealpine.erofs Range: bytes=0-1023
  -> 206, Content-Range: bytes 0-1023/57708544, COOP same-origin,
     COEP credentialless, CORP same-origin
```

Per-strategy results (`worker: true, cpus: 2` unless noted):

| Strategy | Load | Boot | node/npm/JS offline | Verdict |
| --- | --- | --- | --- | --- |
| `url` (single file, Range) | 80 Range requests, 30,064,640 B read | 173 ms | all pass | PASS (baseline; not deployable as one >cap file) |
| `blob` (fetch 4 chunks → Blob → object URL) | chunk fetch 85 ms (loopback), boot 113 ms | 113 ms | `node` 104 ms, `npm` 1826 ms, file run `browser-spike-file-ok 42`; `jitCpus` has 2 entries (both CPUs JIT) | **PASS — recommended product loading** |
| `blockdevice` (custom BlockDevice over chunk buffers) | — | — | — | FAIL as specified; see below |

BlockDevice findings (measured, verbatim SDK error with `worker: true`):

```
BootError: createKernel({ worker: true }): distro is a BlockDevice object,
which cannot cross to the worker; pass its path or URL, or a spec
```

Retried main-thread (`--no-worker`): boots and `node --version` passes, but
SMP is refused — `stats.cpuLimit = {requested: 2, reason: "not-worker"}`,
final `cpus: 1`. So chunk loading for follow-up runtime package is: fetch chunks same-origin,
assemble a `Blob`, pass its object URL with `worker: true, cpus: 2`.
No Worker CPU, no range-stitching endpoint, static immutable chunk files
only — compatible with Cloudflare free static assets.

Runner exit codes: `url` 0, `blob` 0, `blockdevice` (worker) 1,
`blockdevice` (main) 1 (cpuLimit). Commands:
`node scripts/unkernel/run-spike.mjs --strategy <url|blob|blockdevice> [--no-worker]`.

## Browser matrix

| Browser | Version in this environment | Result |
| --- | --- | --- |
| Chrome | 159.0.8154.113 (headless) | **PASS** — COI, JSPI (`checkSupport` jspi true), worker + cpus: 2 boot, offline Node/npm/JS (table above) |
| Firefox | not installed (no `/Applications/Firefox.app`, no `firefox` on PATH) | **UNVERIFIED** — not claimed; needs a Firefox 153+ install + runner (CDP runner is Chrome-specific) |
| Safari | 27.2 (22625.2.8.11.9) via safaridriver, macOS 27.2.1 | **UNVERIFIED** — session creation returned HTTP 500: `Could not create a session: You must enable 'Allow remote automation' in the Developer section of Safari Settings to control Safari via WebDriver.` Enabling that GUI setting was not done unasked |

Re-attempted 2026-12-27 (consolidation follow-up): Firefox still not
installed (no `/Applications/Firefox.app`, nothing on PATH, no Playwright
browser builds cached); Safari still present but automation still blocked
by the same GUI setting. The owner then granted permission to proceed;
enabling via AppleScript GUI scripting was attempted and macOS refused:
`osascript is not allowed assistive access (-1719)` — the TCC
Accessibility gate is per-app and chat permission does not grant it. The
setting therefore remains off; turning it on takes the owner ~10 seconds
(Safari Settings → Advanced → "Allow remote automation") or granting
Accessibility to the terminal app in System Settings. Per execution
plan §3 step 5 ("if unavailable in the agent environment, record exact
unverified status and don't claim it"), the PASS above remains scoped to
Chrome 159 only. No owner waiver is needed for the gate as written; a
waiver would only be needed to claim Firefox/Safari support, which we do
not claim.

## Gate checklist (execution plan §3 browser runtime spike)

- [x] Rebuilt image boots in worker with 2 CPUs in Chrome (`blob`, 113 ms, `cpus: 2`, 2 JIT CPUs)
- [x] Node `v24.24.0` + npm `11.12.1` + JS file run pass without network (Node + Chrome)
- [x] Full served-file manifest within 26,214,400 B cap; target ≤20 MiB met (4×16 MiB chunks; largest asset `unkernel.wasm` 13,346,400 B)
- [x] Browser matrix recorded (Chrome PASS; Firefox/Safari unverified with exact blockers)
- [x] Reproducible build command documented + measured byte-identical twice
- [x] No first-run Node download on any normal PATH; shim unreachable except by explicit `/usr/lib/kw/bin/*` invocation (documented residual, follow-up runtime package guard)

**Rollback:** nothing is published or wired into the product; `dist-unkernel/`
is gitignored build output, no existing Pyodide/WebContainer fallback is
touched, and no VS Code pin changes. Deleting the branch deletes the work.

**Remaining risks / follow-ups for follow-up runtime package+:** (1) Firefox/Safari matrix once
browsers are available/enabled; (2) memory/RSS of a 57,708,544 B Blob +
kernel in a real page (unmeasured here; POC RSS ~120 MiB class — follow-up runtime package/WB12
to measure with data disk); (3) OPFS/data-disk persistence per-distro state
(WB12) and on-demand Python/Go via the lazy community repo mirrored
same-origin (WB13); (4) zstd EROFS (needs upstream patched erofs-utils) to
shrink chunks from 4 to ~3; (5) CI wiring for build+spike (WB14).
