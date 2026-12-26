#!/bin/sh
# Build the ZCode Alpine+Node EROFS image inside an aarch64 Alpine container.
# Driven by build-image.sh (which downloads and verifies every input first);
# may also be run directly on a Linux arm64 host with apk + mkfs.erofs.
#
# Layout (mirrors the documented custom-distro contract of unkernel
# 0.3.0-261211-8c60aa6): Alpine 3.24.4 minirootfs + pinned nodejs/npm baked
# in + the upstream alpine distro's rootfs/ staging files (inittab etc.;
# the kw runtime layer itself, /usr/lib/kw/* and kwbox, is supplied by the
# unkernel base at boot) + user "user" with doas sudo + /usr/lib/kw-distro
# (zcodealpine) + /usr/lib/kw-image + KWDISTRO header (prefetch 0: the image
# is served chunked, not range-prefetched whole).
set -eu

CACHE=${CACHE:-/cache}
KWSRC=${KWSRC:-/kwsrc}
OUT=${OUT:-/out}
ROOTFS=${ROOTFS:-/rootfs}

MINIROOTFS_NAME=${MINIROOTFS_NAME:-alpine-minirootfs-3.24.4-aarch64.tar.gz}
MINIROOTFS_SHA256=${MINIROOTFS_SHA256:-4b14c18f7e90a063b61462ea1462a5732c154bf6adad594974fe6487cd98a8de}
NODEJS_PKG=${NODEJS_PKG:-nodejs=24.24.0-r0}
NODEJS_LIBS_PKG=${NODEJS_LIBS_PKG:-nodejs-libs=24.24.0-r0}
NPM_PKG=${NPM_PKG:-npm=11.12.1-r0}
DOAS_APK=${DOAS_APK:-doas-6.8.2-r8.apk}
DOAS_SHA256=${DOAS_SHA256:-7d35ce1a0a76de43f7621e2099e45bfd83e6d8cf667db657633ab1f374d05f72}
DOAS_SHIM_APK=${DOAS_SHIM_APK:-doas-sudo-shim-0.2.0-r0.apk}
DOAS_SHIM_SHA256=${DOAS_SHIM_SHA256:-731e5a2b9e564c66c10fa98f5db2dc8f8c55ae31017ec5068744d31116691822}
ALPINE_VERSION=${ALPINE_VERSION:-3.24.4}
DISTRO_NAME=${DISTRO_NAME:-zcodealpine}

command -v mkfs.erofs >/dev/null 2>&1 || apk add --no-cache erofs-utils >/dev/null
command -v python3 >/dev/null 2>&1 || apk add --no-cache python3 >/dev/null

echo "$MINIROOTFS_SHA256  $CACHE/$MINIROOTFS_NAME" | sha256sum -c -
echo "$DOAS_SHA256  $CACHE/$DOAS_APK" | sha256sum -c -
echo "$DOAS_SHIM_SHA256  $CACHE/$DOAS_SHIM_APK" | sha256sum -c -

rm -rf "$ROOTFS"
mkdir -p "$ROOTFS" "$OUT"
tar xzf "$CACHE/$MINIROOTFS_NAME" -C "$ROOTFS"

# Install the pinned runtime first, while both repositories are configured
# (npm lives in community).
apk add --root "$ROOTFS" --no-cache "$NODEJS_PKG" "$NODEJS_LIBS_PKG" "$NPM_PKG"
apk add --root "$ROOTFS" --no-cache "$CACHE/$DOAS_APK" "$CACHE/$DOAS_SHIM_APK"

# Upstream's alpine image keeps community lazy: main only in
# /etc/apk/repositories; /etc/kw-apk-lazy has the community line and
# /etc/kw-apk-enable (staged below) adds it back on demand (WB13).
grep "/community$" "$ROOTFS/etc/apk/repositories" > "$ROOTFS/etc/kw-apk-lazy"
grep -v "/community$" "$ROOTFS/etc/apk/repositories" > "$ROOTFS/etc/apk/repositories.kw"
cat "$ROOTFS/etc/apk/repositories.kw" > "$ROOTFS/etc/apk/repositories"
rm "$ROOTFS/etc/apk/repositories.kw"

# Stage unkernel's alpine rootfs/ tree (install_tree semantics: SPDX header
# block stripped, 755/644 by source x-bit, symlinks preserved).
strip_header() {
  awk '
    NR == 1 && /^#!/ { print; next }
    state == 0 && /^(#|\/\/)( |$)/ { hdr = 1; next }
    state == 0 && hdr && /^$/ { state = 1; next }
    state == 0 { exit 1 }
    { print }
    END { if (!state) exit 1 }' "$1"
}
cd "$KWSRC"
find . \( -type f -o -type l \) | sort | while read -r f; do
  rel=${f#./}
  dest="$ROOTFS/$rel"
  mkdir -p "$(dirname "$dest")"
  if [ -L "$f" ]; then
    ln -sfn "$(readlink "$f")" "$dest"
  elif [ -e "$f.license" ]; then
    cat "$f" > "$dest"
  else
    strip_header "$f" > "$dest"
  fi
  if [ ! -L "$f" ]; then
    if [ -x "$f" ]; then chmod 755 "$dest"; else chmod 644 "$dest"; fi
  fi
done
chmod 400 "$ROOTFS/etc/doas.d/kw-user.conf"
echo hvc0 >> "$ROOTFS/etc/securetty"

printf "%s\n" "$DISTRO_NAME" > "$ROOTFS/usr/lib/kw-distro"

# The image's user (uid/gid 1000, wheel/audio/video/input/users, doas sudo).
chroot "$ROOTFS" /bin/sh -c 'adduser -D -u 1000 user; for g in wheel audio video input users; do adduser user $g 2>/dev/null || true; done; id user'
# Fixed shadow last-change day so rebuilds on different days stay identical.
python3 - "$ROOTFS/etc/shadow" <<'PYEOF'
import sys
path = sys.argv[1]
lines = open(path).readlines()
with open(path, "w") as f:
    for line in lines:
        parts = line.rstrip("\n").split(":")
        if parts[0] == "user" and len(parts) > 2:
            parts[2] = "20000"
        f.write(":".join(parts) + "\n")
PYEOF

# Baked-runtime smoke check in the staged rootfs (before packing).
cat > "$ROOTFS/.browser-spike-smoke.js" <<'EOF'
console.log("browser-spike-smoke", process.version, [1, 2, 3].map((x) => x * x).join(","));
EOF
chroot "$ROOTFS" /bin/sh -c 'node --version; npm --version; command -v node; command -v npm; node /.browser-spike-smoke.js'
rm "$ROOTFS/.browser-spike-smoke.js"

# Remove build-volatile files before hashing/packing (apk.log carries
# timestamps; the chroot smoke run leaves npm/node caches under /root and
# a node-compile-cache under /tmp).
rm -rf "$ROOTFS/root/.npm" "$ROOTFS/root/.cache" "$ROOTFS/root/.node_repl_history" 2>/dev/null || true
rm -rf "$ROOTFS/tmp"/* 2>/dev/null || true
for log in "$ROOTFS"/var/log/*; do [ -f "$log" ] && : > "$log"; done

# Deterministic image identity: sha256 over the staged tree (relative path
# + per-file sha256, in sorted order), truncated; UUID derived from the id.
(cd "$ROOTFS" && find . -type f | sort | xargs sha256sum) > "$OUT/tree-sha256.txt"
IMAGE_ID="$DISTRO_NAME-$ALPINE_VERSION-$(sha256sum "$OUT/tree-sha256.txt" | cut -c1-16)"
printf "%s\n" "$IMAGE_ID" > "$ROOTFS/usr/lib/kw-image"
UUID=$(printf "%s" "$IMAGE_ID" | sha256sum | sed -E "s/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/\1-\2-4\3-8\4-\5/")
echo "image id: $IMAGE_ID"
echo "uuid: $UUID"
du -sh "$ROOTFS"

rm -rf "$ROOTFS/var/cache/apk"/* "$ROOTFS/tmp"/* 2>/dev/null || true
mkdir -p "$ROOTFS/var/cache/apk" "$ROOTFS/tmp"

IMG="$OUT/$DISTRO_NAME.erofs"
# LZ4HC: the tested compressor. (deflate images read back corrupt in the
# unkernel guest kernel; the Alpine erofs-utils build has no zstd.)
mkfs.erofs -zlz4hc,level=12 -C131072 -Efragments -L kwroot -U "$UUID" -T 0 --all-time "$IMG" "$ROOTFS"
fsck.erofs "$IMG" >/dev/null && echo "FSCK_OK"

# No fsck --extract readback here: Alpine's erofs-utils 1.9.1 extract
# semantics differ from unkernel's patched build (both missing-dir and
# existing-dir forms fail). The readback that counts is the guest boot in
# the spike (Node + Chrome exec node/npm/JS from this image); fsck above
# covers image structure.

# KWDISTRO header in the first 1024 (unused) bytes: magic, version 1,
# header length 128, image size, prefetch 0 (chunk-served), distro name,
# image id. Same layout as unkernel's guest/lib/image.sh distro_hint().
python3 - "$IMG" "$DISTRO_NAME" "$IMAGE_ID" <<'PYEOF'
import os, struct, sys
img, distro, image = sys.argv[1], sys.argv[2], sys.argv[3]
size = os.path.getsize(img)
assert len(distro.encode()) <= 31 and len(image.encode()) <= 63
head = struct.pack("<8sIIQQ32s64s", b"KWDISTRO", 1, 128, size, 0, distro.encode(), image.encode())
with open(img, "r+b") as f:
    if f.read(1024).strip(b"\0"):
        sys.exit("distro: first 1024 bytes are not free for the distro header")
    f.seek(0)
    f.write(head)
print(f"header written: size={size} distro={distro} image={image}")
PYEOF
fsck.erofs "$IMG" >/dev/null && echo "FSCK_AFTER_HEADER_OK"
printf "%s\n" "$IMAGE_ID" > "$OUT/$DISTRO_NAME.id"
ls -l "$IMG"
sha256sum "$IMG"
