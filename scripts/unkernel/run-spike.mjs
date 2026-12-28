#!/usr/bin/env node
// Run the browser runtime spike browser spike in headless Chrome via CDP:
// spawns serve-spike.mjs, launches Chrome, navigates to spike.html,
// polls window.__browser-spike until done, prints the result JSON, cleans up.
//
//   node run-spike.mjs [--dist DIR] [--strategy url|blob|blockdevice]
//                      [--cpus N] [--no-worker] [--timeout-ms N]
//                      [--chrome PATH]
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const distDir = opt("--dist", join(here, "../../dist-unkernel"));
const strategy = opt("--strategy", "url");
const cpus = opt("--cpus", "2");
const useWorker = !args.includes("--no-worker");
const timeoutMs = Number(opt("--timeout-ms", "240000"));
const serverPort = Number(opt("--server-port", "4179"));
const chromeBin =
  opt("--chrome", null) ??
  process.env.CHROME_BIN ??
  [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((p) => existsSync(p));
if (!chromeBin) {
  console.error("no Chrome found (pass --chrome PATH or set CHROME_BIN)");
  process.exit(2);
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = spawn(process.execPath, ["-e", "require('net').createServer().listen(0,'127.0.0.1',function(){console.log(this.address().port);this.close()})"]);
    let buf = "";
    srv.stdout.on("data", (d) => (buf += d));
    srv.on("close", () => resolve(Number(buf.trim())));
    srv.on("error", reject);
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const server = spawn(process.execPath, [join(here, "serve-spike.mjs"), "--dist", distDir, "--port", String(serverPort)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => process.stderr.write(`[server] ${d}`));
  server.stderr.on("data", (d) => process.stderr.write(`[server!] ${d}`));
  let serverExited = false;
  server.on("exit", () => { serverExited = true; });
  const dbgPort = await freePort();
  const profileDir = mkdtempSync(join(tmpdir(), "browser-spike-chrome-"));
  const chrome = spawn(
    chromeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${dbgPort}`,
      "--remote-debugging-address=127.0.0.1",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  chrome.stderr.on("data", (d) => process.stderr.write(`[chrome] ${d}`));
  const cleanup = () => {
    try { chrome.kill("SIGKILL"); } catch {}
    try { server.kill("SIGKILL"); } catch {}
    try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  };
  process.on("exit", cleanup);

  // Find the page target's WebSocket URL.
  let wsUrl = null;
  const deadline = Date.now() + timeoutMs;
  while (!wsUrl && Date.now() < deadline) {
    if (serverExited) throw new Error("spike server exited before Chrome connected (see [server!] log)");
    try {
      const res = await fetch(`http://127.0.0.1:${dbgPort}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) wsUrl = page.webSocketDebuggerUrl;
    } catch {}
    if (!wsUrl) await sleep(300);
  }
  if (!wsUrl) throw new Error("Chrome DevTools endpoint never came up");

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
  };
  const evaluate = async (expr) => {
    const r = await send("Runtime.evaluate", { returnByValue: true, expression: expr });
    if (r?.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r?.result?.value;
  };

  await send("Page.enable");
  await send("Runtime.enable");
  const qs = new URLSearchParams({ strategy, cpus, worker: useWorker ? "1" : "0" });
  const url = `http://127.0.0.1:${serverPort}/spike.html?${qs}`;
  console.error(`navigating ${url} (chrome=${chromeBin})`);
  await send("Page.navigate", { url });

  let result = null;
  while (Date.now() < deadline) {
    await sleep(500);
    try {
      result = await evaluate("window.__browser-spike && window.__browser-spike.done ? window.__browser-spike.result : null");
    } catch {}
    if (result) break;
  }
  ws.close();
  cleanup();
  if (!result) {
    console.error("FAIL: spike page never finished within timeout");
    process.exit(1);
  }
  console.log(JSON.stringify(result, null, 1));
  console.error(
    `browser spike strategy=${strategy} worker=${useWorker} cpus=${cpus} pass=${result.pass === true}`,
  );
  process.exit(result.pass === true ? 0 : 1);
}

main().catch((e) => {
  console.error("runner error:", e);
  process.exit(1);
});
