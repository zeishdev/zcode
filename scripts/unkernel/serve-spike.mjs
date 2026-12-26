#!/usr/bin/env node
// Same-origin browser spike server: COOP same-origin / COEP credentialless /
// CORP same-origin on every response, Range (206) support for the EROFS
// image and chunk files, immutable caching for /distros and /unkernel.
// Binds 127.0.0.1 only. Used by run-spike.mjs; not a product server
// (product serving is static files/chunks on Cloudflare — see
// docs/unkernel-runtime.md).
//
//   node serve-spike.mjs --dist <dist-unkernel> [--port N]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const distDir = opt("--dist", join(here, "../../dist-unkernel"));
const port = Number(opt("--port", "4179"));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".erofs": "application/octet-stream",
};

function resolvePath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const safe = normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  if (safe === "/spike.html") return join(here, "spike.html");
  if (safe.startsWith("/unkernel/")) return join(distDir, "unkernel/dist", safe.slice("/unkernel/".length));
  if (safe === "/distros/zcodealpine.erofs") return join(distDir, "out/zcodealpine.erofs");
  if (safe === "/distros/chunks.json") return join(distDir, "out/chunks.json");
  if (safe.startsWith("/distros/chunks/")) return join(distDir, "out/chunks", safe.slice("/distros/chunks/".length));
  if (safe === "/asset-manifest.json") return join(distDir, "asset-manifest.json");
  return null;
}

const server = createServer((req, res) => {
  const coi = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "credentialless",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  const file = resolvePath(req.url ?? "/");
  if (!file || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, coi).end("not found\n");
    console.log(`${req.method} ${req.url} -> 404`);
    return;
  }
  const size = statSync(file).size;
  const immutable = req.url.startsWith("/distros/") || req.url.startsWith("/unkernel/");
  const headers = {
    ...coi,
    "Content-Type": MIME[extname(file)] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    ...(immutable ? { "Cache-Control": "public, max-age=31536000, immutable" } : {}),
  };
  const range = req.headers.range;
  let start = 0, end = size - 1, status = 200;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (m[1] === "" && m[2] === "")) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` }).end();
      console.log(`${req.method} ${req.url} Range:${range} -> 416`);
      return;
    }
    if (m[1] === "") {
      start = Math.max(0, size - Number(m[2]));
    } else {
      start = Number(m[1]);
      end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
    }
    if (start > end || start >= size) {
      res.writeHead(416, { ...headers, "Content-Range": `bytes */${size}` }).end();
      console.log(`${req.method} ${req.url} Range:${range} -> 416`);
      return;
    }
    status = 206;
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["Content-Length"] = end - start + 1;
  res.writeHead(status, headers);
  createReadStream(file, { start, end }).pipe(res);
  console.log(`${req.method} ${req.url}${range ? ` Range:${range}` : ""} -> ${status} (${end - start + 1} B)`);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`browser-spike spike server: http://127.0.0.1:${port}/spike.html (dist=${distDir})`);
});
