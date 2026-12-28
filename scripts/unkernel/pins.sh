# Pinned inputs for the browser runtime image — single source of truth.
# Sourced by build-image.sh (bash, host/CI) and build-in-container.sh
# (POSIX sh, inside the build container). Every value uses := so an
# already-set environment variable always wins; keep this file POSIX-safe.
: "${UNKERNEL_VERSION:=0.3.0-261211-8c60aa6}"
: "${UNKERNEL_TARBALL_URL:=https://registry.npmjs.org/unkernel/-/unkernel-$UNKERNEL_VERSION.tgz}"
: "${UNKERNEL_TARBALL_SHA256:=8171889657a74a951d824f1bc9ab8b0347b3f124aa313a3cf4f6acd64ec75a74}"
: "${UNKERNEL_REPO_TAG:=v$UNKERNEL_VERSION}"
: "${UNKERNEL_REPO_URL:=https://api.github.com/repos/pithings/unkernel/tarball/refs/tags/$UNKERNEL_REPO_TAG}"
: "${UNKERNEL_REPO_SHA256:=bbec7ed354eb655df564c8717d394f232b498418c8236e01daa843d399c40e15}"
: "${ALPINE_VERSION:=3.24.4}"
: "${MINIROOTFS_NAME:=alpine-minirootfs-$ALPINE_VERSION-aarch64.tar.gz}"
: "${MINIROOTFS_SHA256:=4b14c18f7e90a063b61462ea1462a5732c154bf6adad594974fe6487cd98a8de}"
: "${DOAS_APK:=doas-6.8.2-r8.apk}"
: "${DOAS_SHA256:=7d35ce1a0a76de43f7621e2099e45bfd83e6d8cf667db657633ab1f374d05f72}"
: "${DOAS_SHIM_APK:=doas-sudo-shim-0.2.0-r0.apk}"
: "${DOAS_SHIM_SHA256:=731e5a2b9e564c66c10fa98f5db2dc8f8c55ae31017ec5068744d31116691822}"
: "${NODEJS_PKG:=nodejs=24.24.0-r0}"
: "${NODEJS_LIBS_PKG:=nodejs-libs=24.24.0-r0}"
: "${NPM_PKG:=npm=11.12.1-r0}"
: "${DISTRO_NAME:=zcodealpine}"
