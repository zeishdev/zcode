# browser runtime spike unkernel image pipeline + browser spike

Builds the ZCode `zcodealpine` EROFS image (Alpine 3.24.4 aarch64 with
pinned Node LTS + npm baked in; Python/Go stay on demand, WB13), splits it
into same-origin chunks under Cloudflare's per-file cap, and proves it
boots offline (no guest network) in a real browser. See
[`docs/spikes/unkernel-browser-spike.md`](../../docs/spikes/unkernel-browser-spike.md) for the
measured report and [`docs/unkernel-runtime.md`](../../docs/unkernel-runtime.md)
for the runtime design follow-up runtime package builds on.

## Build

```bash
bash scripts/unkernel/build-image.sh            # docker (macOS/Linux) or native Linux arm64
node scripts/unkernel/chunk-image.mjs dist-unkernel/out/zcodealpine.erofs dist-unkernel/out/chunks  # re-chunk only
```

Outputs (gitignored `dist-unkernel/`): `out/zcodealpine.erofs` (+ `.id`),
`out/chunks/zcodealpine.erofs.NNN` (16 MiB each), `out/chunks.json`,
`asset-manifest.json`, plus the verified input cache and unpacked
`unkernel/` npm package used by the spike server. Every input is pinned
by version + sha256 in `build-image.sh` / `build-in-container.sh` and
fails closed on mismatch. Build-time network fetches those inputs and
apk packages; the built image runs Node/npm with no network at all.

## Browser spike (real Chrome, headless, CDP)

```bash
node scripts/unkernel/run-spike.mjs --strategy url          # single-file Range serving (baseline)
node scripts/unkernel/run-spike.mjs --strategy blob         # chunks reassembled to a Blob URL
node scripts/unkernel/run-spike.mjs --strategy blockdevice  # chunks behind a BlockDevice
```

Each run serves COOP `same-origin` / COEP `credentialless` same-origin
(via `serve-spike.mjs`), runs `checkSupport()`, boots with
`worker: true, cpus: 2`, and execs (guest network disabled):
`node --version`, `npm --version`, a JS file write+run, `command -v`
resolution, and the offline shim behaviour. Exit code 0 iff all checks
pass; the result JSON (timings, stats, headers) is printed to stdout.
