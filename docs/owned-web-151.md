# Owned VS Code Web 1.151.1 — gate record (Wave 0)

Branch: `wave0-up1-up2-owned-web` · Base: `origin/main` @ `4c31290`

## Discrepancy noted (fail-closed)

The Wave 0 assignment named `docs/plan-vscode-1.151-browser-runtimes.md` and
`docs/plan-vscode-1.151-browser-runtimes-execution.md` §6.2, plus PLAN.md
§4.8. None exist on `origin/main` (PLAN.md ends at §4.7; no `1.151` string
anywhere in the tree). version bump and bundle size gate below therefore follow the assignment's stated
specifics plus the in-tree upgrade procedure in [vscode-pin.md](./vscode-pin.md),
and this gap is recorded rather than papered over with invented plan text.
If §6.2 later lands on main with different steps, it governs and this file
must be reconciled.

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

CI runs `52010190654`, `52010751271`, `52011337626` (2026-12-26): quilt
sync + patch apply **PASS** on 1.151.1 every time. Owned package failed at
dependency install: `ERESOLVE` — `@anthropic-ai/sdk@0.82.0` vs
`claude-agent-sdk@0.3.304` peer `>=0.93.0`. Root cause of the first two
fix attempts missing: vscode@1.151.1 ships **no `package-lock.json`**
(404 at the pin SHA), so `install_deps()` always took the plain
`npm install` branch; attempt-marker logs in run `52011337626` proved the
`npm ci` branch never executes. Both branches now retry loudly with
`--legacy-peer-deps`; verdict awaits run `52011814664`. (Unrelated monorepo
`Build & test` typecheck failures in the same runs — missing `@zcode/protocol`
types in `apps/web`/`apps/cli`, untouched by this diff — are pre-existing
on this base, not version bump and bundle size gate scope.)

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
