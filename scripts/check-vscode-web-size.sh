#!/usr/bin/env bash
# Bundle size gate: owned VS Code Web bundle must be the pinned build and every
# shipped file must fit the Cloudflare Pages per-file limit.
#   hard limit: 26,214,400 B (25 MiB)  — any file over this fails
#   target:     20 MiB (20,971,520 B)  — warn only
# Marker (dist/vscode-web/.zcode-vscode-web.json) must be source=owned at the
# docs/vscode-pin.md commit/tag. Dogfood vscode-web@1.91.1 always fails here.
# Exit: 0 pass · 1 gate fail · 2 missing tree/marker
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="${1:-${ROOT}/dist/vscode-web}"
MAX_BYTES="${ZCODE_VSCODE_WEB_MAX_BYTES:-26214400}"
TARGET_BYTES="${ZCODE_VSCODE_WEB_TARGET_BYTES:-20971520}"

die2() { echo "error: $*" >&2; exit 2; }
fail() { echo "FAIL: $*" >&2; }

command -v node >/dev/null 2>&1 || die2 "node required"
[[ -d "${DIR}" ]] || die2 "vscode-web tree missing: ${DIR} — build owned assets first (CI heavy_build=web)"
MARKER="${DIR}/.zcode-vscode-web.json"
[[ -f "${MARKER}" ]] || die2 "marker missing: ${MARKER}"

PIN_DOC="${ROOT}/docs/vscode-pin.md"
EXPECT_TAG="${ZCODE_EXPECT_VSCODE_TAG:-$(grep -E '^\| \*\*Tag\*\*' "${PIN_DOC}" 2>/dev/null | sed -E 's/.*`([^`]+)`.*/\1/' | head -1)}"
EXPECT_SHA="${ZCODE_EXPECT_VSCODE_SHA:-$(grep -E '^\| \*\*Commit SHA\*\*' "${PIN_DOC}" 2>/dev/null | sed -E 's/.*`([^`]+)`.*/\1/' | head -1)}"
[[ -n "${EXPECT_TAG}" && -n "${EXPECT_SHA}" ]] || die2 "could not parse pin tag/SHA from ${PIN_DOC}"

IFS='|' read -r SRC MCOMMIT MTAG MVER < <(node -e '
const fs = require("fs");
try {
  const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  console.log([m.source || "", m.vscodeCommit || "", m.vscodeTag || "", m.version || ""].join("|"));
} catch (e) { console.log("unparseable|||"); }
' "${MARKER}")

echo "vscode-web gate: dir=${DIR}"
echo "  marker source=${SRC} commit=${MCOMMIT} tag=${MTAG} version=${MVER}"
echo "  pin    tag=${EXPECT_TAG} commit=${EXPECT_SHA}"
echo "  limits max=${MAX_BYTES}B target=${TARGET_BYTES}B"

FAIL=0
if [[ "${SRC}" != "owned" ]]; then
  fail "marker source is '${SRC:-missing}', not 'owned' — refusing dogfood/non-owned bundle"
  FAIL=1
fi
if [[ "${MCOMMIT}" != "${EXPECT_SHA}" && "${MTAG}" != "${EXPECT_TAG}" ]]; then
  fail "marker pin (commit=${MCOMMIT:-none} tag=${MTAG:-none}) matches neither pin commit nor pin tag"
  FAIL=1
fi
if [[ ! -f "${DIR}/out/vs/workbench/workbench.web.main.internal.js" && ! -f "${DIR}/out/vs/loader.js" ]]; then
  fail "missing workbench entry (workbench.web.main.internal.js or loader.js) under ${DIR}/out/vs"
  FAIL=1
fi

# Walk every file; print largest 20. Oversize -> exit 10, over-target -> exit 11.
set +e
node -e '
const fs = require("fs"), path = require("path");
const root = process.argv[1];
const max = Number(process.argv[2]), target = Number(process.argv[3]);
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.isFile() || e.isSymbolicLink()) {
      try { files.push({ size: fs.statSync(p).size, rel: path.relative(root, p) }); } catch {}
    }
  }
})(root);
files.sort((a, b) => b.size - a.size);
console.log(`files: ${files.length}`);
console.log("largest files:");
for (const f of files.slice(0, 20)) console.log(`  ${f.size} ${f.rel}`);
const over = files.filter(f => f.size > max);
const warn = files.filter(f => f.size > target && f.size <= max);
if (warn.length) {
  console.log(`WARN: ${warn.length} file(s) over 20MiB target (still under hard limit):`);
  for (const f of warn) console.log(`  ${f.size} ${f.rel}`);
}
if (over.length) {
  console.log(`OVERSIZE ${over.length} file(s) over ${max}B:`);
  for (const f of over) console.log(`  ${f.size} ${f.rel}`);
  process.exit(10);
}
process.exit(warn.length ? 11 : 0);
' "${DIR}" "${MAX_BYTES}" "${TARGET_BYTES}"
WALK_RC=$?
set -e
if [[ "${WALK_RC}" -eq 10 ]]; then
  fail "a shipped file exceeds ${MAX_BYTES}B (Cloudflare Pages per-file limit)"
  FAIL=1
elif [[ "${WALK_RC}" -eq 11 ]]; then
  echo "note: bundle passes hard limit but exceeds the 20MiB target"
elif [[ "${WALK_RC}" -ne 0 ]]; then
  die2 "size walk failed (rc=${WALK_RC})"
fi

if [[ "${FAIL}" -ne 0 ]]; then
  echo "FAIL: owned vscode-web gate" >&2
  exit 1
fi
echo "PASS: owned vscode-web at pin ${EXPECT_TAG}, every file <= ${MAX_BYTES}B"
