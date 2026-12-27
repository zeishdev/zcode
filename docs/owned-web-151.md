# Owned VS Code Web 1.151.1 — gate record (Wave 0)

Branch: `wave0-up1-up2-owned-web` · Base: `origin/main` @ `4c31290`

## Plan reconciliation

The execution plan (`docs/plan-vscode-1.151-browser-runtimes-execution.md`
§6.2) and design plan were not on `origin/main` when this work started;
they existed only in checkpoint commit `5c1d0bd`. Both documents now land
verbatim on this branch, and PLAN.md §4.8 carries the plan's owner-decision
intro above the executed tracker rows. The version bump and bundle size
gate below followed §6.2's steps (read from that checkpoint text, plus the
in-tree upgrade procedure in [vscode-pin.md](./vscode-pin.md)); no plan
text was invented. Remaining packages follow the landed plan docs.

## Version bump 1.129.0 → 1.151.1

| Field | Value |
| --- | --- |
| Tag | `1.151.1` |
| Commit SHA | `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d` |
| Submodule | `vendor/vscode` gitlink updated (no local checkout; ~7.5 GiB free) |
| Node | `.nvmrc` @1.151.1 = `24.22.3` (CI already provisions Node 24) |

Quilt patch refresh for 1.151.1 (CI run `51985608943` failed fast —
`patch does not apply` on 0001 — then refreshed against the three upstream
files at `5333c1dd…`, fetched individually; no local VS Code build):

- `0001` — context drifted (target now line 68); regenerated, same semantic
  change (`Event<SessionEvent>` annotation). `git apply --check` OK.
- `0002` — **dropped**: `build/gulpfile.reh.ts` @1.151.1 no longer imports
  `compileBuildWithManglingTask` (no mangling reference in the file), so the
  patch target is gone. Removed from `patches/series`.
- `0003` — applies cleanly unchanged (`git apply --check` rc=0).

Full bundle applicability is still proven only by re-running CI
`heavy_build=web` below (it runs `scripts/sync-vscode.sh` + package).

CI runs `52010190654` → `52013958223` (2026-12-26), in order:

1. Quilt sync + patch apply on 1.151.1: **PASS** in every run.
2. Dependency install took five iterations, each measured:
   `ERESOLVE` on the `@anthropic-ai/sdk@0.82.0` vs
   `claude-agent-sdk@0.3.304` peer (`>=0.93.0`) — vscode@1.151.1 ships no
   `package-lock.json` (404 at the pin), so the npm-install branch ran;
   a loud `--legacy-peer-deps` retry then reached VS Code's
   `preinstall.ts`, which rejects npm outright: 1.151.1 is pnpm-based
   (`pnpm-lock.yaml`, `packageManager: pnpm@12.26.0`). Install now uses
   pnpm via corepack (`--frozen-lockfile`, loud unfrozen retry).
   Native builds then needed system headers: `libx11-dev` +
   `libxkbfile-dev` (native-keymap) and `libkrb5-dev` (kerberos
   `gssapi.h`), added to the CI job.
3. Run `52013958223`: full compile + package **built**, owned marker
   verified (`source=owned`, commit `5333c1dd…`, tag `1.151.1`), then the
   bundle size gate **FAILED** — 4 of 1,782 files over 26,214,400 B:
   `out/vs/sessions/sessions.web.main.internal.js.map` 112,457,520 B,
   `out/vs/workbench/workbench.web.main.internal.js.map` 111,987,652 B,
   `out/vs/workbench/workbench.web.main.internal.js` 53,173,371 B,
   `out/vs/sessions/sessions.web.main.internal.js` 53,150,914 B.

**Gate verdict after run `52013958223`: FAIL.** Minified/split packaging
followed (runs `52151367490`, `52152452317`, 2026-12-27):

| Packaging stage | workbench main JS | sessions main JS | .map files shipped |
| --- | --- | --- | --- |
| Unminified (`vscode-web-ci`) | 53,173,371 B | 53,150,914 B | 2 over cap (112 MB / 111 MB) |
| Upstream minified (`vscode-web-min-ci`) | 26,778,064 B | 26,734,736 B | 0 (82 stripped in staging; upstream points maps at a CDN base) |
| + terser second pass (oversize files only) | 26,692,351 B | 26,645,250 B | 0 |

Cap is 26,214,400 B (target ≤20 MiB). After minify + terser the two main
bundles are still over by 477,951 B and 430,850 B (~1.7%).

**Gate verdict: FAIL (fail-closed), unchanged.** Remaining step per
execution plan UP5 step 1: real chunking. Upstream `build/next/bundle.ts`
bundles each entry (`format: 'esm'`, no `splitting`) in separate builds,
so the workbench and sessions entries each duplicate the shared core.
Chunking means a quilt patch to `build/next` making one multi-entry
esbuild build with `splitting: true` and bounded chunk names, loader/
manifest updates, and browser-boot proof — substantial upstream-build
surgery that needs its own focused effort with CI iterations; it was not
attempted blind here. Until it passes: no deploy of this bundle (the
deploy script already fails closed; no dogfood fallback). The monorepo
`Build & test` / Playwright failures seen in earlier runs were separately
fixed (missing workspace dependency edge, turbo build ordering, disposable
status provider, Playwright exclusion from the unit-test step) and are
green on this branch since run `52152454647`.

## Bundle size gate (isolated from feature work)

Decisive gate: **every shipped file ≤ 26,214,400 B** (25 MiB Cloudflare Pages
per-file limit), **target ≤ 20 MiB** (20,971,520 B, warn-only). No silent
fallback to `vscode-web@1.91.1` anywhere in the shipped path.

- `scripts/check-vscode-web-size.sh` — marker must be `"source":"owned"` and
  pin commit/tag must match `docs/vscode-pin.md`; prints the 20 largest files;
  exit 1 on any oversize/wrong-source/wrong-pin, exit 2 on missing tree.
- `scripts/build-web.sh --package` runs the gate after staging; a failing
  gate fails the package (no downgrade to dogfood).
- CI `vscode-web-build` job runs the gate and accepts either owned entry
  (`workbench.web.main.internal.js` or `loader.js`).
- `scripts/deploy-cloudflare.sh` no longer downloads dogfood 1.91.1 when the
  owned tree is oversize/absent — it dies with the remediation. Limit is
  26,214,400 B.
- `scripts/fetch-vscode-web.sh` stays an explicit local dogfood path (loud
  log lines) but `ZCODE_REQUIRE_OWNED=1` makes it die instead of falling back.

## CI gate (heavy build — CI only, never local)

```bash
git push -u origin wave0-up1-up2-owned-web
gh workflow run ci.yml --ref wave0-up1-up2-owned-web -f heavy_build=web
gh run watch <run-id> --exit-status
```

Result: recorded in PLAN.md §4.8 / §10 on this branch after the run.
Gate PASS requires: quilt sync OK on 1.151.1, `source=owned` marker at the
pin commit, size gate exit 0. Any failure = branch evidence only, no PR.

Rollback: `git revert` the version bump and bundle size gate commits (or delete the branch); the
gitlink returns to `125df467…`. No other package is touched.
