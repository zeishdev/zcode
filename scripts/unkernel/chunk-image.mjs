#!/usr/bin/env node
// Split the EROFS image into fixed-size same-origin chunk files and write
// chunks.json ({image, imageSize, imageSha256, chunkBytes, chunks[]}).
// Every chunk must be <= 26,214,400 B (Cloudflare per-file hard cap);
// the default 16 MiB chunks also meet the <= 20 MiB build target.
//
//   node chunk-image.mjs <image.erofs> <outDir> [chunkBytes]
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const HARD_CAP = 26_214_400;
const [imagePath, outDir, chunkBytesArg] = process.argv.slice(2);
if (!imagePath || !outDir) {
  console.error("usage: node chunk-image.mjs <image.erofs> <outDir> [chunkBytes]");
  process.exit(2);
}
const chunkBytes = Number(chunkBytesArg ?? 16 * 1024 * 1024);
if (!Number.isInteger(chunkBytes) || chunkBytes <= 0 || chunkBytes > HARD_CAP) {
  console.error(`chunkBytes must be an integer in 1..${HARD_CAP} (got ${chunkBytesArg})`);
  process.exit(2);
}

mkdirSync(outDir, { recursive: true });
const buf = readFileSync(imagePath);
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const chunks = [];
for (let i = 0, off = 0; off < buf.length; i++, off += chunkBytes) {
  const slice = buf.subarray(off, Math.min(off + chunkBytes, buf.length));
  const file = `${basename(imagePath)}.${String(i).padStart(3, "0")}`;
  writeFileSync(join(outDir, file), slice);
  chunks.push({ file, offset: off, size: slice.length, sha256: sha256(slice) });
  if (slice.length > HARD_CAP) {
    console.error(`chunk ${file} is ${slice.length} B > ${HARD_CAP} B cap`);
    process.exit(1);
  }
}
const manifest = {
  image: basename(imagePath),
  imageSize: buf.length,
  imageSizeBytes: statSync(imagePath).size,
  imageSha256: sha256(buf),
  chunkBytes,
  chunks,
};
const out = join(dirname(outDir), "chunks.json");
writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
console.log(`image ${manifest.image}: ${manifest.imageSizeBytes} B sha256=${manifest.imageSha256}`);
for (const c of chunks) console.log(`  ${c.file} offset=${c.offset} size=${c.size} sha256=${c.sha256}`);
console.log(`wrote ${out} (${chunks.length} chunks)`);
