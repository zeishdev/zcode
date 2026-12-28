#!/usr/bin/env bash
# Compile / package owned VS Code Web assets from vendor/vscode (M0d).
# Production staging: dist/vscode-web (also preferred by scripts/fetch-vscode-web.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VSCODE="${ROOT}/vendor/vscode"
OUT_DIR="${ROOT}/dist/vscode-web"
NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
export NODE_OPTIONS

CHECK_ONLY=0
DEPS_ONLY=0
COMPILE_ONLY=0
PACKAGE=0
SPIKE=0

usage() {
  cat <<'EOF'
Usage: scripts/build-web.sh [options]

  --check          Verify prerequisites (node major, vendor, disk) and exit
  --deps-only      Install vendor/vscode npm deps only
  --compile-only   Only gulp compile-web
  --package        Full product package: gulp vscode-web → stage dist/vscode-web
  --spike          Document-friendly: list gulp tasks + node version matrix hints
  -h, --help

Env:
  ZCODE_SKIP_SYNC=1     skip quilt sync
  NODE_OPTIONS          default --max-old-space-size=8192

Node: vendor/vscode .nvmrc expects Node 24.x for full builds.
Dogfood fallback (no owned build): ./scripts/fetch-vscode-web.sh

Note: @vscode/test-web is for extension unit tests only — never stage it as product.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check) CHECK_ONLY=1; shift ;;
    --deps-only) DEPS_ONLY=1; shift ;;
    --compile-only) COMPILE_ONLY=1; shift ;;
    --package) PACKAGE=1; shift ;;
    --spike) SPIKE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown arg: $1" >&2; usage; exit 2 ;;
  esac
done

log() { printf '==> %s\n' "$*"; }
die() { echo "error: $*" >&2; exit 1; }
warn() { echo "warning: $*" >&2; }

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "missing required command: $1"
}

node_major() {
  node -p "process.versions.node.split('.')[0]"
}

check_disk() {
  local avail_kb
  avail_kb=$(df -k "${ROOT}" | awk 'NR==2 {print $4}')
  if [[ -n "${avail_kb}" && "${avail_kb}" -lt 20971520 ]]; then
    warn "less than ~20GB free — full vscode-web package often needs 30–40GB free"
  fi
}

check_prereqs() {
  need_cmd node
  need_cmd npm
  need_cmd git
  [[ -d "${VSCODE}" ]] || die "vendor/vscode missing — run scripts/add-vscode-submodule.sh"
  [[ -f "${VSCODE}/package.json" ]] || die "vendor/vscode/package.json missing"

  local major expected
  major="$(node_major)"
  expected="$(tr -d '[:space:]' < "${VSCODE}/.nvmrc" 2>/dev/null | cut -d. -f1 || echo 24)"
  log "node $(node -v) (major=${major}) npm $(npm -v)"
  log "vscode $(cd "${VSCODE}" && git rev-parse --short HEAD) ($(cd "${VSCODE}" && git describe --tags --always 2>/dev/null || echo unknown))"
  log "vendor .nvmrc expects Node ${expected}.x"
  if [[ "${major}" != "${expected}" ]]; then
    warn "Node major ${major} != expected ${expected} — use nvm/fnm: nvm install ${expected} && nvm use"
    warn "Full gulp vscode-web may fail or produce wrong output on mismatched Node"
  fi
  check_disk
}

# --- installer strategies ----------------------------------------------------
# One retry policy for every installer: run the primary command, and only
# on failure warn loudly and run the fallback. Each strategy is a small
# named function so install_deps() is a dispatch table, not three copies
# of the same attempt/fallback dance.
try_then_fallback() { # try_then_fallback <warn-message> <primary-fn> <fallback-fn>
  local warn_msg="$1" primary="$2" fallback="$3"
  "$primary" || { warn "$warn_msg"; "$fallback"; }
}

pnpm_install_frozen() {
  log "install_deps: pnpm install --frozen-lockfile (pnpm-lock.yaml at pin)"
  pnpm install --frozen-lockfile
}
pnpm_install_unfrozen() {
  log "install_deps: pnpm install (unfrozen retry)"
  pnpm install
}
npm_ci_strict() {
  log "install_deps: npm ci attempt 1"
  npm ci --no-audit --no-fund
}
npm_ci_legacy() {
  log "install_deps: npm ci attempt 2 (--legacy-peer-deps)"
  npm ci --no-audit --no-fund --legacy-peer-deps
}
npm_install_strict() {
  log "install_deps: npm install attempt 1 (no lockfile at pin)"
  npm install --no-audit --no-fund
}
npm_install_legacy() {
  log "install_deps: npm install attempt 2 (--legacy-peer-deps)"
  npm install --no-audit --no-fund --legacy-peer-deps
}

install_deps() {
  log "Installing npm deps in vendor/vscode (isolated from monorepo pnpm)"
  # @vscode/ripgrep postinstall downloads GitHub releases; anonymous 403s are common.
  # Prefer GITHUB_TOKEN (CI provides secrets.GITHUB_TOKEN; local: gh auth token).
  if [[ -z "${GITHUB_TOKEN:-}" ]] && command -v gh >/dev/null 2>&1; then
    GITHUB_TOKEN="$(gh auth token 2>/dev/null || true)"
    export GITHUB_TOKEN
  fi
  if [[ -n "${GITHUB_TOKEN:-}" ]]; then
    log "GITHUB_TOKEN present for @vscode/ripgrep postinstall"
  else
    warn "GITHUB_TOKEN unset — @vscode/ripgrep may 403 on GitHub releases; set token or use CI"
  fi
  (
    cd "${VSCODE}"
    # Dispatch on the lockfile the pin actually ships:
    # - pnpm-lock.yaml: VS Code 1.151.1 is pnpm-based (packageManager
    #   pnpm@12.26.0; its preinstall.ts rejects npm — CI run 52012508473).
    # - package-lock.json: upstream lockfile has a peer conflict
    #   (@anthropic-ai/sdk ^0.82.0 vs claude-agent-sdk peer >=0.93.0).
    # - neither (the 1.151.1 case, verified): fresh resolution hits the
    #   same peer conflict, so the same loud legacy retry applies.
    if [[ -f pnpm-lock.yaml ]]; then
      corepack enable
      try_then_fallback "pnpm install --frozen-lockfile failed; retrying unfrozen" \
        pnpm_install_frozen pnpm_install_unfrozen
    elif [[ -f package-lock.json ]]; then
      try_then_fallback "npm ci failed on upstream peer conflict; retrying with --legacy-peer-deps" \
        npm_ci_strict npm_ci_legacy
    else
      try_then_fallback "npm install failed on upstream peer conflict; retrying with --legacy-peer-deps" \
        npm_install_strict npm_install_legacy
    fi
  )
}

list_spike() {
  log "M0d spike inventory"
  check_prereqs
  if [[ -d "${VSCODE}/node_modules" ]]; then
    log "node_modules present"
  else
    warn "node_modules missing — run: ./scripts/build-web.sh --deps-only"
  fi
  if [[ -x "${VSCODE}/node_modules/.bin/gulp" ]] || [[ -f "${VSCODE}/node_modules/gulp/bin/gulp.js" ]]; then
    log "Listing gulp tasks matching *web* (may take a few seconds)"
    (
      cd "${VSCODE}"
      # Prefer npm run gulp if scripted
      if npm run -s gulp -- --tasks-simple 2>/dev/null | rg -i 'web|vscode-web' | head -40; then
        :
      else
        npx --no-install gulp --tasks-simple 2>/dev/null | rg -i 'web|vscode-web' | head -40 || true
      fi
    ) || warn "could not list gulp tasks (deps incomplete?)"
  fi
  cat <<'EOF'

Recommended owned-web sequence (Node 24, 30GB+ free disk):

  nvm install 24 && nvm use        # matches vendor/vscode/.nvmrc
  ./scripts/build-web.sh --deps-only
  ./scripts/build-web.sh --compile-only   # gulp compile-web
  ./scripts/build-web.sh --package        # gulp vscode-web + stage dist/vscode-web

Fallback dogfood (no pin alignment):

  ./scripts/fetch-vscode-web.sh           # vscode-web@1.91.1 npm package

Gulp tasks of interest (1.129):
  compile-web
  esbuild-vscode-web / esbuild-vscode-web-min
  vscode-web / vscode-web-ci / vscode-web-min
EOF
}

compile_web() {
  log "gulp compile-web (long-running)"
  (
    cd "${VSCODE}"
    npm run gulp compile-web
  )
}

# --- packaging strategies -----------------------------------------------------
# Each strategy is one named function returning non-zero on failure;
# package_web() tries them in order. Upstream 1.151.1 gulpfile.vscode.web.ts
# defines minified variants (vscode-web-min-ci): esbuild minify on, source
# maps pointed at a CDN base instead of shipped files, and packageTask
# filters *.map out of the packaged tree. The unminified bundle measured
# 53,173,371 B main JS + 112 MB maps (CI run 52013958223) — over the
# 26,214,400 B deploy cap — so minified is primary, unminified is fallback
# evidence only (the size gate will still fail it honestly).
strategy_vscode_web_min_ci() {
  log "strategy: gulp vscode-web-min-ci (minified esbuild bundle)"
  (cd "${VSCODE}" && npm run gulp vscode-web-min-ci)
}
strategy_vscode_web_ci() {
  log "strategy: gulp vscode-web-ci (unminified esbuild bundle)"
  (cd "${VSCODE}" && npm run gulp vscode-web-ci)
}
strategy_without_mangling_min_ci() {
  log "strategy: compile-build-without-mangling + vscode-web-min-ci"
  (cd "${VSCODE}" && npm run gulp compile-build-without-mangling && npm run gulp vscode-web-min-ci)
}
strategy_vscode_web_min() {
  log "strategy: gulp vscode-web-min (full, mangler may error)"
  (cd "${VSCODE}" && npm run gulp vscode-web-min)
}

# Staged tree must ship no source maps and no sourceMappingURL references:
# maps are devtools-only, the minified upstream build points them at a CDN
# we do not proxy, and no *.map file may count against the size cap.
strip_source_maps() {
  local dir="$1" count
  count=$(find "${dir}" -name '*.map' -type f | wc -l | tr -d ' ')
  if [[ "${count}" -gt 0 ]]; then
    log "strip_source_maps: removing ${count} .map file(s) from staged tree"
    find "${dir}" -name '*.map' -type f -delete
  fi
  # Drop sourceMappingURL comment lines from JS/CSS (external or dangling).
  # Portable find/read loop (BSD grep lacks --include, BSD xargs lacks -r).
  find "${dir}" \( -name '*.js' -o -name '*.css' \) -type f -print0 2>/dev/null \
    | while IFS= read -r -d '' f; do
        grep -q 'sourceMappingURL' "$f" 2>/dev/null || continue
        perl -pi -e 's{^\s*//[#@]\s*sourceMappingURL=.*$}{}m; s{/\*#[ ]*sourceMappingURL=[^*]*\*/}{}g' "$f"
      done || true
}

# Second-pass minify for any staged script still over the deploy cap.
# Upstream esbuild minification measured 26,778,064 B / 26,734,736 B on the
# two main bundles (cap 26,214,400 B, CI run 52151367490) — ~2% over, so a
# conservative terser pass (no property mangling, script mode) is applied
# only to oversize files. The size gate afterwards remains decisive.
CAP_BYTES=26214400
shrink_oversize_js() {
  local dir="$1"
  [[ "${ZCODE_SKIP_TERSER:-0}" == "1" ]] && return 0
  local f before after
  while IFS= read -r -d '' f; do
    before=$(wc -c < "$f" | tr -d ' ')
    log "shrink_oversize_js: terser pass on ${f} (${before} B)"
    if npx -y terser@5 "${f}" --compress passes=2,ecma=2022 --mangle --output "${f}.terser.tmp"; then
      mv "${f}.terser.tmp" "${f}"
      after=$(wc -c < "$f" | tr -d ' ')
      log "shrink_oversize_js: ${before} -> ${after} B"
    else
      warn "terser failed on ${f} — left unchanged, gate will decide"
      rm -f "${f}.terser.tmp"
    fi
  done < <(find "${dir}" -name '*.js' -type f -size +"${CAP_BYTES}"c -print0 2>/dev/null)
}

package_web() {
  local ok=0 strategy=""
  local strategies=(strategy_vscode_web_min_ci strategy_vscode_web_ci strategy_without_mangling_min_ci strategy_vscode_web_min)
  local fn
  for fn in "${strategies[@]}"; do
    if "${fn}"; then
      ok=1
      strategy="${fn}"
      break
    fi
    warn "packaging strategy ${fn} failed — trying next"
  done
  [[ "${ok}" -eq 1 ]] || die "all vscode-web package strategies failed (see docs/m0d-owned-web-spike.md)"
  log "package_web: built with ${strategy}"

  local built=""
  # Prefer full product package (monorepo/vscode-web) over intermediate out-vscode-web.
  local candidates=(
    "${ROOT}/vscode-web"
    "${VSCODE}/.build/vscode-web"
    "${VSCODE}/.build/vscode-web-min"
    "${VSCODE}/out-vscode-web"
    "${VSCODE}/out-vscode-web-min"
    "${ROOT}/out-vscode-web"
  )
  for c in "${candidates[@]}"; do
    if [[ -d "${c}/out/vs/workbench" ]] || [[ -d "${c}/vs/workbench" ]]; then
      built="${c}"
      break
    fi
  done
  if [[ -z "${built}" ]]; then
    built="$(find "${VSCODE}/.build" -maxdepth 2 -type d -name 'vscode-web*' 2>/dev/null | head -1 || true)"
  fi

  [[ -n "${built}" && -d "${built}" ]] || die "could not locate vscode-web output — see docs/building-vscode.md"

  log "Staging ${built} → ${OUT_DIR}"
  rm -rf "${OUT_DIR}"
  mkdir -p "${OUT_DIR}"

  # Normalize layouts into dist/vscode-web/out/vs/... expected by /vscode/* host.
  # - Product package: already has out/
  # - esbuild intermediate (out-vscode-web): vs/ at top → wrap under out/
  if [[ -d "${built}/out/vs" ]]; then
    if command -v rsync >/dev/null 2>&1; then
      rsync -a "${built}/" "${OUT_DIR}/"
    else
      cp -R "${built}/." "${OUT_DIR}/"
    fi
  elif [[ -d "${built}/vs" ]]; then
    mkdir -p "${OUT_DIR}/out"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a "${built}/" "${OUT_DIR}/out/"
    else
      cp -R "${built}/." "${OUT_DIR}/out/"
    fi
  else
    die "unrecognized vscode-web layout at ${built}"
  fi

  local entry="unknown"
  if [[ -f "${OUT_DIR}/out/vs/workbench/workbench.web.main.internal.js" ]]; then
    entry="workbench.web.main.internal.js"
  elif [[ -f "${OUT_DIR}/out/vs/loader.js" ]]; then
    entry="loader.js"
  fi
  [[ "${entry}" != "unknown" ]] || die "staged tree missing workbench entry under ${OUT_DIR}/out/vs"

  # Workbench loads system extension files from /vscode/extensions (not only packageJSON embeds).
  local web_ext_src=""
  for c in "${VSCODE}/.build/web/extensions" "${VSCODE}/.build/extensions"; do
    if [[ -d "${c}/typescript-language-features" ]] || [[ -d "${c}/json-language-features" ]]; then
      web_ext_src="${c}"
      break
    fi
  done
  if [[ -n "${web_ext_src}" ]]; then
    log "Staging builtin web extensions from ${web_ext_src}"
    rm -rf "${OUT_DIR}/extensions"
    mkdir -p "${OUT_DIR}/extensions"
    if command -v rsync >/dev/null 2>&1; then
      rsync -a "${web_ext_src}/" "${OUT_DIR}/extensions/"
    else
      cp -R "${web_ext_src}/." "${OUT_DIR}/extensions/"
    fi
  else
    log "WARN: missing ${VSCODE}/.build/web/extensions — language features will 404 at runtime"
  fi

  # TextMate tokenizer + other AMD node_modules (syntax highlighting)
  if [[ -x "${ROOT}/scripts/stage-vscode-web-node-modules.sh" ]]; then
    bash "${ROOT}/scripts/stage-vscode-web-node-modules.sh" "${OUT_DIR}" || \
      warn "stage-vscode-web-node-modules failed — syntax highlighting may be monochrome"
  fi

  # Ship no source maps (see strip_source_maps): packaged upstream trees
  # already exclude them; intermediate esbuild trees do not.
  strip_source_maps "${OUT_DIR}"
  shrink_oversize_js "${OUT_DIR}"

  cat > "${OUT_DIR}/.zcode-vscode-web.json" <<EOF
{
  "source": "owned",
  "path": "${built}",
  "strategy": "${strategy}",
  "entry": "${entry}",
  "vscodeCommit": "$(cd "${VSCODE}" && git rev-parse HEAD)",
  "vscodeTag": "$(cd "${VSCODE}" && git describe --tags --always 2>/dev/null || echo unknown)",
  "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "node": "$(node -v)",
  "webExtensions": "$( [[ -d "${OUT_DIR}/extensions/typescript-language-features" ]] && echo yes || echo no )",
  "oniguruma": "$( [[ -f "${OUT_DIR}/node_modules/vscode-oniguruma/release/onig.wasm" ]] && echo yes || echo no )"
}
EOF
  mkdir -p "${ROOT}/dist/web"
  cp "${OUT_DIR}/.zcode-vscode-web.json" "${ROOT}/dist/web/.zcode-build.json"
  log "Owned vscode-web staged at dist/vscode-web (entry=${entry})"

  if [[ -x "${ROOT}/scripts/brand-vscode-nls.sh" ]]; then
    bash "${ROOT}/scripts/brand-vscode-nls.sh" "${OUT_DIR}"
  fi

  if [[ -d "${ROOT}/vscode-web" ]]; then
    log "Removing intermediate ${ROOT}/vscode-web (staged to dist/vscode-web)"
    rm -rf "${ROOT}/vscode-web"
  fi

  # bundle size gate gate: owned-at-pin marker + every shipped file <= 26,214,400 B.
  # A failing gate fails the package; there is no dogfood downgrade.
  log "Checking owned bundle size gate (scripts/check-vscode-web-size.sh)"
  bash "${ROOT}/scripts/check-vscode-web-size.sh" "${OUT_DIR}"
}

main() {
  if [[ "${SPIKE}" -eq 1 ]]; then
    list_spike
    exit 0
  fi

  check_prereqs

  if [[ "${CHECK_ONLY}" -eq 1 ]]; then
    log "Prerequisites OK"
    exit 0
  fi

  if [[ "${ZCODE_SKIP_SYNC:-0}" != "1" ]]; then
    log "Syncing vscode + patches"
    bash "${ROOT}/scripts/sync-vscode.sh"
  fi

  if [[ ! -d "${VSCODE}/node_modules" ]] || [[ "${DEPS_ONLY}" -eq 1 ]]; then
    install_deps
  fi
  if [[ "${DEPS_ONLY}" -eq 1 ]]; then
    log "Deps ready"
    exit 0
  fi

  if [[ "${PACKAGE}" -eq 1 ]]; then
    # Package task typically depends on compile; run full vscode-web
    package_web
    log "build-web --package complete"
    exit 0
  fi

  # Default / --compile-only
  compile_web
  mkdir -p "${ROOT}/dist/web"
  cat > "${ROOT}/dist/web/.zcode-build.json" <<EOF
{
  "kind": "vscode-web-compile",
  "vscodeCommit": "$(cd "${VSCODE}" && git rev-parse HEAD)",
  "note": "Sources compiled (compile-web); run --package to stage product tree",
  "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "node": "$(node -v)"
}
EOF
  log "compile-web finished; marker at dist/web/.zcode-build.json"
  log "Next: ./scripts/build-web.sh --package   # stages dist/vscode-web"
}

main
