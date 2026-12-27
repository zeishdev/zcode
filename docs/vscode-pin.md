# VS Code pin

| Field | Value |
| --- | --- |
| **Policy** | Latest **stable** tag at kickoff (KD21); Wave 0 version bump intentional bump to 1.151.1 |
| **Tag** | `1.151.1` |
| **Commit SHA** | `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d` |
| **Remote** | https://github.com/microsoft/vscode.git |
| **Submodule path** | `vendor/vscode` |
| **Pinned** | 2026-12-26 (version bump; was `1.129.0` @ `125df467…`) |
| **Node (.nvmrc @1.151.1)** | `24.22.3` |

Tag corroborated 2026-12-26 by `git ls-remote https://github.com/microsoft/vscode.git refs/tags/1.151.1` and `gh api repos/microsoft/vscode/git/ref/tags/1.151.1` (lightweight tag → commit). See [owned-web-151.md](./owned-web-151.md) for the version bump and bundle size gate gate record.

## Workflow

```bash
# First time (or CI):
./scripts/add-vscode-submodule.sh
./scripts/sync-vscode.sh

# After editing core (prefer not to):
export QUILT_PATCHES="$PWD/patches"
cd vendor/vscode
quilt new 0001-my-change.patch
# edit files
quilt refresh
cd ../..
# commit patches/ and series
```

## Rules

- **quilt** is the supported patch tool for `vendor/vscode` (code-server-style).
- Prefer product code in `packages/` and `extensions/` over core patches.
- Do **not** use `patch-package` on the submodule.
- Production web assets must be built from this pin (or a later intentional bump), never from `@vscode/test-web`.

## Builds

See [building-vscode.md](./building-vscode.md) for `scripts/build-server.sh` / `scripts/build-web.sh`.

## Upgrade procedure

1. Read VS Code release notes for web/server changes.
2. Bump submodule to new stable tag; update this file (tag + full SHA).
3. `quilt push -a`; fix conflicts; `quilt refresh`.
4. Rebuild web + server; run smoke suite.
5. Tag `zcode-x.y.z+vscode.a.b.c`.
