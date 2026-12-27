#!/usr/bin/env bash
# Fixture tests for check-vscode-web-size.sh (no VS Code tree needed).
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GATE="${ROOT}/scripts/check-vscode-web-size.sh"
SHA="$(grep -E '^\| \*\*Commit SHA\*\*' "${ROOT}/docs/vscode-pin.md" | sed -E 's/.*`([^`]+)`.*/\1/')"
TAG="$(grep -E '^\| \*\*Tag\*\*' "${ROOT}/docs/vscode-pin.md" | sed -E 's/.*`([^`]+)`.*/\1/')"
BASE="$(mktemp -d)"
trap 'rm -rf "${BASE}"' EXIT
PASS=0 FAIL=0
mk_tree() {
  local d="${BASE}/$1"
  mkdir -p "${d}/out/vs/workbench"
  printf '{"source":"%s","vscodeCommit":"%s","vscodeTag":"%s","version":"%s"}' "$2" "$3" "$4" "$5" > "${d}/.zcode-vscode-web.json"
  echo x > "${d}/out/vs/workbench/workbench.web.main.internal.js"
  echo "${d}"
}
expect() { # name expected_rc dir
  local name="$1" want="$2" dir="$3" got
  bash "${GATE}" "${dir}" >"${BASE}/out.log" 2>&1; got=$?
  if [[ "${got}" -eq "${want}" ]]; then echo "ok: ${name} (rc=${got})"; PASS=$((PASS+1));
  else echo "FAIL: ${name} want rc=${want} got rc=${got}"; sed 's/^/    /' "${BASE}/out.log"; FAIL=$((FAIL+1)); fi
}
D="$(mk_tree pass owned "${SHA}" "${TAG}" "")"; expect "owned at pin passes" 0 "${D}"
D="$(mk_tree dogfood dogfood-npm "" "" "1.91.1")"; expect "dogfood 1.91.1 fails" 1 "${D}"
D="$(mk_tree wrongpin owned 125df4672b8a6a34975303c6b0baa124e560a4f7 1.129.0 "")"; expect "wrong pin fails" 1 "${D}"
D="$(mk_tree oversize owned "${SHA}" "${TAG}" "")"; truncate -s 26214401 "${D}/out/vs/workbench/big.js"; expect "file >26214400B fails" 1 "${D}"
D="$(mk_tree warn owned "${SHA}" "${TAG}" "")"; truncate -s 22000000 "${D}/out/vs/workbench/mid.js"; expect ">20MiB target warns but passes" 0 "${D}"
expect "missing tree rc=2" 2 "${BASE}/does-not-exist"
echo "passed=${PASS} failed=${FAIL}"
[[ "${FAIL}" -eq 0 ]]
