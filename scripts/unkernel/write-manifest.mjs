#!/usr/bin/env node
// Write dist-unkernel/asset-manifest.json: pins, the built EROFS image,
// its chunks, and every unkernel browser asset the spike serves, each with
// byte size + sha256. The size gate (<= 26,214,400 B per served file) is
// checked here and fails the build if any served file exceeds it.
//
//   node write-manifest.mjs <distDir> <outJson>
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const HARD_CAP = 26_214_400;
const TARGET = 20 * 1024 * 1024;
const [distDir, outJson] = process.argv.slice(2);
if (!distDir || !outJson) {
  console.error("usage: node write-manifest.mjs <distDir> <outJson>");
  process.exit(2);
}
const sha256File = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const entry = (p, servedPath) => {
  const st = statSync(p);
  return {
    path: servedPath,
    size: st.size,
    sha256: sha256File(p),
    withinHardCap: st.size <= HARD_CAP,
    withinTarget20MiB: st.size <= TARGET,
  };
};

const outDir = join(distDir, "out");
const imageId = readFileSync(join(outDir, "zcodealpine.id"), "utf8").trim();
const chunksDoc = JSON.parse(readFileSync(join(outDir, "chunks.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(distDir, "unkernel", "package.json"), "utf8"));

const unkernelAssets = [];
const walk = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(wasm|mjs)$/.test(name)) {
      unkernelAssets.push(entry(p, `/unkernel/${relative(join(distDir, "unkernel", "dist"), p)}`));
    }
  }
};
walk(join(distDir, "unkernel", "dist"));

const chunkEntries = chunksDoc.chunks.map((c) =>
  entry(join(outDir, "chunks", c.file), `/distros/chunks/${c.file}`));

const manifest = {
  generatedBy: "scripts/unkernel/write-manifest.mjs",
  unkernel: {
    name: pkg.name,
    version: pkg.version,
    license: pkg.license,
    repository: pkg.repository?.url,
    enginesNode: pkg.engines?.node,
    tarballSha256: "8171889657a74a951d824f1bc9ab8b0347b3f124aa313a3cf4f6acd64ec75a74",
  },
  image: {
    distroName: "zcodealpine",
    imageId,
    alpineVersion: "3.24.4",
    packages: { nodejs: "24.24.0-r0", "nodejs-libs": "24.24.0-r0", npm: "11.12.1-r0" },
    compressor: "lz4hc,level=12 -C131072 -Efragments",
    label: "kwroot",
    file: entry(join(outDir, "zcodealpine.erofs"), "/distros/zcodealpine.erofs (build artifact; served split into chunks, single-file serving is spike-baseline only)"),
    chunkBytes: chunksDoc.chunkBytes,
    chunks: chunkEntries,
  },
  unkernelAssets,
  sizeGate: {
    hardCapBytes: HARD_CAP,
    targetBytes: TARGET,
    servedFilesChecked: chunkEntries.length + unkernelAssets.length,
    allWithinHardCap: [...chunkEntries, ...unkernelAssets].every((e) => e.withinHardCap),
  },
};
if (!manifest.sizeGate.allWithinHardCap) {
  console.error("FAIL: a served file exceeds the 26,214,400 B cap");
  process.exit(1);
}
writeFileSync(outJson, JSON.stringify(manifest, null, 2) + "\n");
console.log(`wrote ${outJson}`);
console.log(`image ${imageId}: ${manifest.image.file.size} B sha256=${manifest.image.file.sha256}`);
console.log(`chunks: ${chunkEntries.length} (max ${Math.max(...chunkEntries.map((c) => c.size))} B)`);
console.log(`unkernel assets: ${unkernelAssets.length}; served files within cap: ${manifest.sizeGate.allWithinHardCap}`);
if (!existsSync(outJson)) process.exit(1);
