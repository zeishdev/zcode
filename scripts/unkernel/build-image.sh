#!/usr/bin/env bash
# browser runtime spike: build the ZCode unkernel image (zcodealpine.erofs), split it into
# Cloudflare-safe chunks, and write dist-unkernel/asset-manifest.json.
#
#   bash scripts/unkernel/build-image.sh [--chunk-bytes N]
#
# Inputs are pinned and sha256-verified (below). The rootfs is assembled in
# an aarch64 Alpine container (docker) so the build also works on macOS CI;
# on a Linux arm64 host with apk + mkfs.erofs + python3 it runs natively.
# Build-time network is used to fetch the pinned inputs and apk packages;
# the resulting image itself needs no network for Node/npm (browser runtime spike gate).
# Output is not committed: dist-unkernel/ is gitignored build output.
set -euo pipefail

cd "$(dirname "$0")/../.."
ROOT=$PWD
DIST="$ROOT/dist-unkernel"
CACHE="$DIST/cache"
CHUNK_BYTES=$((16 * 1024 * 1024))

while [ $# -gt 0 ]; do
  case "$1" in
    --chunk-bytes) CHUNK_BYTES=$2; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

# --- pins (single source of truth: scripts/unkernel/pins.sh) ----------------
. "$ROOT/scripts/unkernel/pins.sh"

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1;
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}
fetch_verified() { # url dest sha256
  local url=$1 dest=$2 want=$3 got
  mkdir -p "$(dirname "$dest")"
  if [ ! -f "$dest" ]; then curl -fsSL -o "$dest" "$url"; fi
  got=$(sha256 "$dest")
  if [ "$got" != "$want" ]; then
    echo "sha256 mismatch for $dest: got $got want $want" >&2; exit 1
  fi
  echo "verified $dest ($got)"
}

mkdir -p "$CACHE" "$DIST/out"
fetch_verified "$UNKERNEL_TARBALL_URL" "$CACHE/unkernel-$UNKERNEL_VERSION.tgz" "$UNKERNEL_TARBALL_SHA256"
fetch_verified "$UNKERNEL_REPO_URL" "$CACHE/unkernel-repo-$UNKERNEL_REPO_TAG.tgz" "$UNKERNEL_REPO_SHA256"
fetch_verified "https://dl-cdn.alpinelinux.org/alpine/v3.24/releases/aarch64/$MINIROOTFS_NAME" \
  "$CACHE/$MINIROOTFS_NAME" "$MINIROOTFS_SHA256"
fetch_verified "https://dl-cdn.alpinelinux.org/alpine/v3.24/main/aarch64/$DOAS_APK" \
  "$CACHE/$DOAS_APK" "$DOAS_SHA256"
fetch_verified "https://dl-cdn.alpinelinux.org/alpine/v3.24/main/aarch64/$DOAS_SHIM_APK" \
  "$CACHE/$DOAS_SHIM_APK" "$DOAS_SHIM_SHA256"

# Unpack the unkernel npm package (browser assets for the spike) and the
# repo tarball (only guest/distro/alpine/rootfs staging files are used).
rm -rf "$DIST/unkernel" "$DIST/unkernel-repo"
mkdir -p "$DIST/unkernel"
tar xzf "$CACHE/unkernel-$UNKERNEL_VERSION.tgz" -C "$DIST/unkernel" --strip-components=1
mkdir -p "$DIST/unkernel-repo"
tar xzf "$CACHE/unkernel-repo-$UNKERNEL_REPO_TAG.tgz" -C "$DIST/unkernel-repo" --strip-components=1
KWSRC="$DIST/unkernel-repo/guest/distro/alpine/rootfs"
[ -f "$KWSRC/etc/inittab" ] || { echo "staging tree missing: $KWSRC" >&2; exit 1; }

export CACHE KWSRC OUT="$DIST/out" ROOTFS="$DIST/out/rootfs"
export MINIROOTFS_NAME MINIROOTFS_SHA256 DOAS_APK DOAS_SHA256 DOAS_SHIM_APK DOAS_SHIM_SHA256
export ALPINE_VERSION

if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
  echo "building in docker (alpine:$ALPINE_VERSION, linux/arm64)..."
  docker run --rm --platform linux/arm64 \
    -v "$CACHE:/cache:ro" -v "$KWSRC:/kwsrc:ro" \
    -v "$ROOT/scripts/unkernel:/scripts:ro" -v "$DIST/out:/out" \
    -e CACHE=/cache -e KWSRC=/kwsrc -e OUT=/out -e ROOTFS=/rootfs \
    -e MINIROOTFS_NAME -e MINIROOTFS_SHA256 -e DOAS_APK -e DOAS_SHA256 \
    -e DOAS_SHIM_APK -e DOAS_SHIM_SHA256 -e ALPINE_VERSION \
    -e NODEJS_PKG -e NODEJS_LIBS_PKG -e NPM_PKG -e DISTRO_NAME \
    "alpine:$ALPINE_VERSION" sh /scripts/build-in-container.sh
else
  # Native Linux arm64 path: build-in-container.sh installs erofs-utils and
  # python3 itself when mkfs.erofs is missing.
  if [ "$(uname -s)" != Linux ] || [ "$(uname -m)" != aarch64 ]; then
    echo "error: docker unavailable and host is not Linux aarch64" >&2
    echo "run this in CI or on a dev machine with docker (see scripts/unkernel/README.md)" >&2
    exit 1
  fi
  echo "building natively on this host..."
  CACHE="$CACHE" KWSRC="$KWSRC" OUT="$OUT" ROOTFS="$ROOTFS" \
    bash "$ROOT/scripts/unkernel/build-in-container.sh"
fi

IMG="$DIST/out/zcodealpine.erofs"
[ -f "$IMG" ] || { echo "image not produced: $IMG" >&2; exit 1; }

# Split into same-origin chunks (each <= chunk bytes, well under the
# 26,214,400 B Cloudflare per-file cap) and write the asset manifest.
node "$ROOT/scripts/unkernel/chunk-image.mjs" "$IMG" "$DIST/out/chunks" "$CHUNK_BYTES"
node "$ROOT/scripts/unkernel/write-manifest.mjs" "$DIST" "$DIST/asset-manifest.json"

echo "done: $IMG"
echo "manifest: $DIST/asset-manifest.json"
