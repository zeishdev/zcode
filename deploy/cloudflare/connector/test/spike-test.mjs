#!/usr/bin/env node
/**
 * free-connector spike harness: proves the connector<->gateway protocol against a
 * loopback REH stand-in (HTTP + minimal RFC6455 WS echo server, built-ins
 * only). Run against `wrangler dev --local` for the local simulator proof,
 * or against the deployed workers.dev URL for the live free-tier proof.
 *
 *   CONNECTOR_GATEWAY=http://127.0.0.1:8791 CONNECTOR_ENROLL_SECRET=… CONNECTOR_SESSION_SECRET=… \
 *     node test/spike-test.mjs
 *
 * Exit 0 only if every check passes. Prints one JSON result line per check
 * plus a final summary. Secrets come from env only; never printed, never argv.
 * In proxied sandboxes add `node --use-env-proxy` for the live URL.
 */
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const connectorPath = join(here, '..', 'connector.mjs');

const gateway = (process.env.CONNECTOR_GATEWAY ?? 'http://127.0.0.1:8791').replace(/\/$/, '');
const enrollSecret = process.env.CONNECTOR_ENROLL_SECRET ?? '';
const sessionSecret = process.env.CONNECTOR_SESSION_SECRET ?? '';
const REH_PORT = 18081;
if (!enrollSecret || !sessionSecret) {
  console.error('harness: CONNECTOR_ENROLL_SECRET and CONNECTOR_SESSION_SECRET required');
  process.exit(2);
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });
  console.log(JSON.stringify(results[results.length - 1]));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Loopback REH stand-in: HTTP endpoints + WS echo (minimal RFC6455 server).
// ---------------------------------------------------------------------------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function wsAccept(key) {
  return createHash('sha1').update(key + WS_GUID).digest('base64');
}
function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) { header = Buffer.from([0x80 | opcode, len]); }
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([header, payload]);
}
class FrameParser {
  constructor(onFrame) { this.buf = Buffer.alloc(0); this.onFrame = onFrame; this.fragments = []; }
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      if (this.buf.length < 2) return;
      const fin = (this.buf[0] & 0x80) !== 0;
      const opcode = this.buf[0] & 0x0f;
      const masked = (this.buf[1] & 0x80) !== 0;
      let len = this.buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); offset = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); offset = 10; }
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < offset + maskLen + len) return;
      const mask = masked ? this.buf.subarray(offset, offset + 4) : null;
      let payload = Buffer.from(this.buf.subarray(offset + maskLen, offset + maskLen + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      this.buf = this.buf.subarray(offset + maskLen + len);
      if (opcode === 0x9) { this.onFrame(0x8a, payload); continue; } // ping -> pong (opcode faked below)
      if (opcode === 0x8) { this.onFrame(0x8, payload); continue; }
      if (opcode === 0x0 || !fin) { this.fragments.push(payload); if (!fin) continue; payload = Buffer.concat(this.fragments); this.fragments = []; }
      this.onFrame(opcode === 0x0 ? 0x2 : opcode, payload);
    }
  }
}

const rehServer = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/version') {
    res.writeHead(200, { 'content-type': 'application/json', 'x-reh-standin': 'connector' });
    res.end(JSON.stringify({ tag: 'connector-standin-1.151.1', authority: 'test' }));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/echo') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-echo-len': String(body.length) });
      res.end(body);
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/large') {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(randomBytes(1024 * 1024));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'not_found' }));
});
rehServer.on('upgrade', (req, socket) => {
  if (!req.url.startsWith('/ws-echo')) { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${wsAccept(key)}\r\n\r\n`,
  );
  const parser = new FrameParser((opcode, payload) => {
    if (opcode === 0x8) { socket.end(encodeFrame(0x8, payload)); socket.destroy(); return; }
    if (opcode === 0x8a) { socket.write(encodeFrame(0x8a, payload)); return; }
    socket.write(encodeFrame(opcode === 0x1 ? 0x1 : 0x2, payload));
  });
  socket.on('data', (c) => parser.push(c));
  socket.on('error', () => socket.destroy());
});
await new Promise((r) => rehServer.listen(REH_PORT, '127.0.0.1', r));
check('standin_listening', true, `127.0.0.1:${REH_PORT}`);

// ---------------------------------------------------------------------------
// Enroll a device (secret in header, token in response body only).
// ---------------------------------------------------------------------------
const enrollRes = await fetch(`${gateway}/v1/enroll`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-enroll-secret': enrollSecret },
  body: JSON.stringify({ name: 'connector-harness' }),
});
check('enroll_http', enrollRes.ok, `HTTP ${enrollRes.status}`);
const { deviceId, token } = await enrollRes.json();
check('enroll_no_secret_in_url', !`${enrollRes.url}`.includes(token), 'token absent from enroll URL');

// ---------------------------------------------------------------------------
// Connector subprocess (token via env, never argv).
// ---------------------------------------------------------------------------
let connectorProc = null;
let connectorLog = '';
function startConnector() {
  connectorProc = spawn(process.execPath, [connectorPath, '--gateway', gateway, '--reh', `http://127.0.0.1:${REH_PORT}`], {
    env: { ...process.env, ZCODE_CONNECTOR_DEVICE_ID: deviceId, ZCODE_CONNECTOR_TOKEN: token, ZCODE_CONNECTOR_GATEWAY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  connectorProc.stdout.on('data', (d) => { connectorLog += d; });
  connectorProc.stderr.on('data', (d) => { connectorLog += d; });
  return connectorProc;
}
startConnector();
await sleep(500);
try {
  const ps = execFileSync('ps', ['-o', 'command=', '-p', String(connectorProc.pid)], { encoding: 'utf8' });
  check('connector_argv_no_token', !ps.includes(token), 'token absent from connector argv');
} catch (e) {
  check('connector_argv_no_token', false, `ps failed: ${e.message}`);
}
// No listening sockets owned by the connector (outbound-only).
try {
  const lsof = execFileSync('lsof', ['-nP', '-i', '-a', '-p', String(connectorProc.pid)], { encoding: 'utf8' });
  check('connector_no_listen', !/^.*LISTEN/m.test(lsof), lsof.split('\n').filter(Boolean).length + ' socket rows, none LISTEN');
} catch (e) {
  check('connector_no_listen', false, `lsof failed: ${e.message}`);
}

async function gwFetch(path, init = {}) {
  return fetch(`${gateway}/g/${deviceId}${path}`, {
    ...init,
    headers: { 'x-zcode-session': sessionSecret, ...(init.headers ?? {}) },
  });
}
async function waitOnline(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await gwFetch('/version');
      if (r.ok) return true;
    } catch { /* connector not up yet */ }
    await sleep(500);
  }
  return false;
}
const onlineOk = await waitOnline();
check('connector_online', onlineOk, onlineOk ? 'HTTP proxy reachable within 15 s' : `log tail: ${connectorLog.slice(-400)}`);

// HTTP GET through gateway -> loopback stand-in.
{
  const t0 = Date.now();
  const r = await gwFetch('/version');
  const body = await r.json().catch(() => ({}));
  check('http_get_proxy', r.ok && body.tag === 'connector-standin-1.151.1', `HTTP ${r.status} in ${Date.now() - t0} ms`);
  check('http_get_header', r.headers.get('x-reh-standin') === 'connector', `x-reh-standin=${r.headers.get('x-reh-standin')}`);
}
// HTTP POST echo (64 KiB) through gateway.
{
  const payload = randomBytes(65536);
  const r = await gwFetch('/echo', { method: 'POST', body: payload });
  const echoed = Buffer.from(await r.arrayBuffer());
  check('http_post_echo_64k', r.ok && echoed.equals(payload), `HTTP ${r.status}, ${echoed.length} B echoed`);
}
// Unauthenticated browser request must be rejected.
{
  const r = await fetch(`${gateway}/g/${deviceId}/version`);
  check('http_unauth_rejected', r.status === 401, `HTTP ${r.status} without session header`);
}

// WS bridge: mint ticket, connect, present ticket as first frame, echo text.
async function openBrowserWs(relayPath) {
  const t = await fetch(`${gateway}/v1/ticket`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-zcode-session': sessionSecret },
    body: JSON.stringify({ deviceId }),
  });
  if (!t.ok) throw new Error(`ticket HTTP ${t.status}`);
  const { ticket } = await t.json();
  const wsUrl = `${gateway.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')}/g/${deviceId}${relayPath}`;
  const client = new WebSocket(wsUrl);
  client.binaryType = 'arraybuffer';
  await new Promise((resolve, reject) => {
    client.addEventListener('open', resolve, { once: true });
    client.addEventListener('error', (ev) => reject(new Error(`ws open failed: ${ev.type} ${ev.message ?? ''}`)), { once: true });
    client.addEventListener('close', (ev) => reject(new Error(`ws closed during open: code=${ev.code} reason=${ev.reason}`)), { once: true });
  });
  client.send(`connector-ticket:${ticket}`);
  return client;
}
function wsEchoOnce(client, payload, isText) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('echo timeout')), 15000);
    client.addEventListener('message', function onMsg(ev) {
      clearTimeout(timer);
      client.removeEventListener('message', onMsg);
      resolve(ev.data);
    }, { once: true });
    client.send(payload, { binary: !isText });
  });
}
let browserWs = null;
try {
  browserWs = await openBrowserWs('/ws-echo');
  const t0 = Date.now();
  const echoed = await wsEchoOnce(browserWs, 'hello-connector', true);
  check('ws_text_echo', echoed === 'hello-connector', `echo in ${Date.now() - t0} ms`);
  // Latency sample: 20 small echoes.
  const times = [];
  for (let i = 0; i < 20; i++) {
    const s = Date.now();
    await wsEchoOnce(browserWs, `ping-${i}`, true);
    times.push(Date.now() - s);
  }
  times.sort((a, b) => a - b);
  check('ws_rtt_20', true, `p50=${times[10]} ms max=${times[19]} ms`);
  // Large frame: 1 MiB binary echo.
  const big = randomBytes(1024 * 1024);
  const s = Date.now();
  const echoedBig = await wsEchoOnce(browserWs, big, false);
  const ok = echoedBig instanceof ArrayBuffer && Buffer.from(echoedBig).equals(big);
  check('ws_large_frame_1mib', ok, `1 MiB echo in ${Date.now() - s} ms`);
  browserWs.close();
  browserWs = null;
} catch (e) {
  check('ws_bridge', false, `${e.message} | connector log: ${connectorLog.slice(-300)}`);
  try { browserWs?.close(); } catch { /* ignore */ }
  browserWs = null;
}

// Reconnect: kill connector hard, restart it, proxy must work again.
{
  connectorProc.kill('SIGKILL');
  await sleep(1000);
  const offline = await gwFetch('/version').then((r) => r.status).catch(() => 0);
  check('offline_after_kill', offline === 503 || offline === 0, `HTTP ${offline} while connector down`);
  startConnector();
  check('reconnect_after_kill', await waitOnline(), 'HTTP proxy reachable after connector restart');
  try {
    const ws2 = await openBrowserWs('/ws-echo');
    const echoed = await wsEchoOnce(ws2, 'after-reconnect', true);
    check('ws_after_reconnect', echoed === 'after-reconnect', 'WS echo after reconnect');
    ws2.close();
  } catch (e) {
    check('ws_after_reconnect', false, e.message);
  }
}

// Revoke: new attaches blocked, live connector dropped by the DO.
{
  const r = await fetch(`${gateway}/v1/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-enroll-secret': enrollSecret },
    body: JSON.stringify({ deviceId }),
  });
  check('revoke_http', r.ok, `HTTP ${r.status}`);
  await sleep(1000);
  const after = await gwFetch('/version').then((x) => x.status).catch(() => 0);
  check('revoked_blocks_http', after === 403, `HTTP ${after} after revoke`);
  check('token_not_in_logs', !connectorLog.includes(token), 'connector logs contain no token');
  connectorProc.kill('SIGTERM');
}

rehServer.close();
const passed = results.filter((r) => r.ok).length;
console.log(JSON.stringify({ summary: `${passed}/${results.length} checks passed`, gateway }));
process.exit(passed === results.length ? 0 : 1);
