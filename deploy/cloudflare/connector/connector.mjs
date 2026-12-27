#!/usr/bin/env node
/**
 * free-connector spike connector: outbound-only bridge from this machine to a free
 * Cloudflare Worker+DO gateway (option a), forwarding to a loopback REH.
 *
 *   node connector.mjs --gateway https://<worker> --reh http://127.0.0.1:18081
 *
 * Env:
 *   ZCODE_CONNECTOR_DEVICE_ID  enrolled device id (required unless --enroll)
 *   ZCODE_CONNECTOR_TOKEN      device token from enroll (required unless --enroll)
 *   ZCODE_ENROLL_SECRET        only with --enroll; sent as a header, never a URL
 *
 * Flags:
 *   --enroll                   enroll this device (prints id; token to a 0600 file)
 *   --token-file <path>        write/read token file (default: ~/.zcode-connector-token)
 *   --gateway <url>            gateway origin (required)
 *   --reh <url>                loopback REH origin (default http://127.0.0.1:18081)
 *
 * Invariants: dials out only (no listening sockets), token never in argv,
 * URLs, or logs; auto-reconnects with backoff; heartbeat every 20 s.
 * In proxied sandboxes run with `node --use-env-proxy`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function parseArgs(argv) {
  const out = { enroll: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--enroll') out.enroll = true;
    else if (a === '--gateway') out.gateway = argv[++i];
    else if (a === '--reh') out.reh = argv[++i];
    else if (a === '--token-file') out.tokenFile = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const gateway = (args.gateway ?? process.env.ZCODE_CONNECTOR_GATEWAY ?? '').replace(/\/$/, '');
const reh = (args.reh ?? process.env.ZCODE_REH_URL ?? 'http://127.0.0.1:18081').replace(/\/$/, '');
const tokenFile = args.tokenFile ?? join(homedir(), '.zcode-connector-token');

if (!gateway) {
  console.error('connector: --gateway <worker origin> is required');
  process.exit(2);
}
const gatewayWs = gateway.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');

let deviceId = process.env.ZCODE_CONNECTOR_DEVICE_ID ?? '';
let token = process.env.ZCODE_CONNECTOR_TOKEN ?? '';

if (args.enroll) {
  const secret = process.env.ZCODE_ENROLL_SECRET ?? '';
  if (!secret) {
    console.error('connector: ZCODE_ENROLL_SECRET is required for --enroll');
    process.exit(2);
  }
  const res = await fetch(`${gateway}/v1/enroll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-enroll-secret': secret },
    body: JSON.stringify({ name: `connector-spike-${process.platform}` }),
  });
  if (!res.ok) {
    console.error(`connector: enroll failed HTTP ${res.status}`);
    process.exit(1);
  }
  const body = await res.json();
  deviceId = body.deviceId;
  token = body.token;
  writeFileSync(tokenFile, JSON.stringify({ deviceId, token }), { mode: 0o600 });
  console.log(`connector: enrolled device=${deviceId} token_file=${tokenFile}`);
} else if (!token && existsSync(tokenFile)) {
  try {
    const saved = JSON.parse(readFileSync(tokenFile, 'utf8'));
    deviceId = deviceId || saved.deviceId || '';
    token = saved.token || '';
  } catch { /* fall through to the explicit error below */ }
}

if (!deviceId || !token) {
  console.error('connector: device id + token required (env, --enroll, or token file)');
  process.exit(2);
}

const b64encode = (bytes) => Buffer.from(bytes).toString('base64');
const b64decode = (b64) => new Uint8Array(Buffer.from(b64, 'base64'));

/** streamId -> WebSocket(loopback REH) for bridged WS streams */
const wsStreams = new Map();
/** streamId -> queued gateway messages until the loopback socket opens */
const wsPending = new Map();

function send(obj) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

let ws = null;
let stopped = false;
let heartbeat = null;

async function handleHttpReq(msg) {
  try {
    const headers = { ...(msg.headers ?? {}) };
    delete headers.host;
    delete headers.connection;
    delete headers['content-length'];
    const init = { method: msg.method ?? 'GET', headers };
    if (msg.bodyB64 && init.method !== 'GET' && init.method !== 'HEAD') {
      init.body = Buffer.from(msg.bodyB64, 'base64');
    }
    const res = await fetch(`${reh}${msg.path.startsWith('/') ? msg.path : `/${msg.path}`}`, init);
    const body = new Uint8Array(await res.arrayBuffer());
    const outHeaders = {};
    res.headers.forEach((v, k) => { if (!['content-length', 'connection'].includes(k)) outHeaders[k] = v; });
    send({
      t: 'http-resp', id: msg.id, status: res.status,
      headers: outHeaders, bodyB64: b64encode(body),
    });
  } catch (err) {
    send({ t: 'http-resp', id: msg.id, status: 502, headers: {}, bodyB64: b64encode(new TextEncoder().encode(String(err))) });
  }
}

function handleOpen(msg) {
  if (msg.kind !== 'ws') return;
  const target = `${reh.replace(/^http/, 'ws')}${msg.path.startsWith('/') ? msg.path : `/${msg.path}`}`;
  const upstream = new WebSocket(target);
  upstream.binaryType = 'arraybuffer';
  wsStreams.set(msg.id, upstream);
  if (!wsPending.has(msg.id)) wsPending.set(msg.id, []);
  upstream.addEventListener('open', () => {
    const queued = wsPending.get(msg.id) ?? [];
    wsPending.delete(msg.id);
    for (const q of queued) {
      if (q.kind === 'text') upstream.send(new TextDecoder().decode(b64decode(q.dataB64 ?? '')));
      else upstream.send(b64decode(q.dataB64 ?? ''));
    }
  });
  upstream.addEventListener('message', async (ev) => {
    if (typeof ev.data === 'string') {
      send({ t: 'ws-data', id: msg.id, kind: 'text', dataB64: b64encode(new TextEncoder().encode(ev.data)) });
    } else {
      const buf = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : new Uint8Array(await ev.data.arrayBuffer());
      send({ t: 'ws-data', id: msg.id, kind: 'bin', dataB64: b64encode(buf) });
    }
  });
  upstream.addEventListener('close', () => {
    wsStreams.delete(msg.id);
    send({ t: 'ws-close', id: msg.id });
  });
  upstream.addEventListener('error', () => {
    wsStreams.delete(msg.id);
    send({ t: 'ws-close', id: msg.id });
  });
}

function handleWsData(msg) {
  const upstream = wsStreams.get(msg.id);
  if (!upstream) return;
  if (upstream.readyState !== WebSocket.OPEN) {
    // Loopback dial still in flight: queue instead of dropping (the browser
    // may send immediately after presenting its ticket).
    const q = wsPending.get(msg.id) ?? [];
    q.push(msg);
    wsPending.set(msg.id, q);
    return;
  }
  const bytes = b64decode(msg.dataB64 ?? '');
  if (msg.kind === 'text') upstream.send(new TextDecoder().decode(bytes));
  else upstream.send(bytes);
}

function handleWsClose(msg) {
  const upstream = wsStreams.get(msg.id);
  wsStreams.delete(msg.id);
  wsPending.delete(msg.id);
  try { upstream?.close(1000); } catch { /* ignore */ }
}

async function onMessage(ev) {
  let msg;
  try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data)); }
  catch { return; }
  if (msg.t === 'auth-ok') {
    console.log(`connector: online device=${deviceId} reh=${reh}`);
    return;
  }
  if (msg.t === 'auth-fail') {
    console.error('connector: authentication failed (revoked or bad token); not retrying');
    stopped = true;
    try { ws?.close(); } catch { /* ignore */ }
    return;
  }
  if (msg.t === 'http-req') void handleHttpReq(msg);
  else if (msg.t === 'open') handleOpen(msg);
  else if (msg.t === 'ws-data') handleWsData(msg);
  else if (msg.t === 'ws-close') handleWsClose(msg);
}

function connect() {
  if (stopped) return;
  const url = `${gatewayWs}/connector/ws?d=${encodeURIComponent(deviceId)}`;
  ws = new WebSocket(url);
  ws.addEventListener('open', () => {
    // Credential rides in the first frame body, never the URL.
    ws.send(JSON.stringify({ t: 'auth', deviceId, token }));
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'ping' }));
    }, 20_000);
  });
  ws.addEventListener('message', (ev) => { void onMessage(ev); });
  ws.addEventListener('close', () => {
    if (heartbeat) clearInterval(heartbeat);
    for (const upstream of wsStreams.values()) { try { upstream.close(); } catch { /* ignore */ } }
    wsStreams.clear();
    if (stopped) { process.exit(1); return; }
    const wait = 1000 + Math.floor(Math.random() * 1000);
    console.log(`connector: disconnected; reconnecting in ${wait} ms`);
    setTimeout(connect, wait);
  });
  ws.addEventListener('error', () => { try { ws.close(); } catch { /* ignore */ } });
}

process.on('SIGINT', () => { stopped = true; try { ws?.close(); } catch { /* ignore */ } process.exit(0); });
process.on('SIGTERM', () => { stopped = true; try { ws?.close(); } catch { /* ignore */ } process.exit(0); });

console.log(`connector: dialing gateway (device id only in URL)`);
connect();
