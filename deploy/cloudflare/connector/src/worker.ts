/**
 * free-connector spike (option a): ZCode connector over WSS terminated by a free
 * Worker + Durable Object (SQLite backend).
 *
 * Topology (no inbound ports on the user machine, no shared Wisp):
 *   browser ──HTTPS/WS──▶ Worker ──▶ DO (per device) ◀──WSS── connector ──▶ loopback REH
 *
 * The user's connector dials OUT to /connector/ws and authenticates with the
 * first frame (device token in the frame body, never in a URL). Browser-side
 * product auth is the host-only cookie bridge (follow-up remote-auth package); this spike stands in with
 * an `x-zcode-session` header (HTTP) and a short-lived single-use ticket sent
 * as the first WS frame (WS), because Node test clients cannot set cookies.
 *
 * DO storage is minimal: one row per device, one row per outstanding ticket.
 * No per-frame writes. Browser<->connector sockets use the WebSocket
 * Hibernation API so an idle DO is not billed duration.
 */

export interface Env {
  CONNECTOR_HUB: DurableObjectNamespace;
  CONNECTOR_ENROLL_SECRET?: string;
  CONNECTOR_SESSION_SECRET?: string;
}

const CONNECTOR_TAG_PREFIX = 'connector:';
const BROWSER_TAG_PREFIX = 'browser:';

interface ControlMessage {
  t: string;
  id?: string;
  kind?: string;
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  status?: number;
  bodyB64?: string;
  dataB64?: string;
  token?: string;
  deviceId?: string;
  message?: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64encode(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

function b64decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Enrollment/revocation share one gate: secret present and header matches. */
function enrollAuthorized(request: Request, env: Env): boolean {
  return !!env.CONNECTOR_ENROLL_SECRET
    && request.headers.get('x-enroll-secret') === env.CONNECTOR_ENROLL_SECRET;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // Enrollment / revocation: secret only in header, token only in POST body.
    if (path === '/v1/enroll' && request.method === 'POST') {
      if (!enrollAuthorized(request, env)) {
        return json({ error: 'unauthorized' }, 401);
      }
      const body = (await request.json().catch(() => ({}))) as { name?: string };
      const deviceId = crypto.randomUUID();
      const token = randomToken();
      const stub = env.CONNECTOR_HUB.get(env.CONNECTOR_HUB.idFromName(`device:${deviceId}`));
      const res = await stub.fetch('https://do/internal/enroll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId, tokenHash: await sha256Hex(token), name: body.name ?? '' }),
      });
      if (!res.ok) return json({ error: 'enroll_failed' }, 502);
      // Token is returned exactly once, in the response body. Never logged.
      return json({ deviceId, token, hub: '/connector/ws' });
    }

    if (path === '/v1/revoke' && request.method === 'POST') {
      if (!enrollAuthorized(request, env)) {
        return json({ error: 'unauthorized' }, 401);
      }
      const body = (await request.json().catch(() => ({}))) as { deviceId?: string };
      if (!body.deviceId) return json({ error: 'missing deviceId' }, 400);
      const stub = env.CONNECTOR_HUB.get(env.CONNECTOR_HUB.idFromName(`device:${body.deviceId}`));
      await stub.fetch('https://do/internal/revoke', {
        method: 'POST',
        headers: { 'x-connector-device-id': body.deviceId },
      });
      return json({ revoked: true });
    }

    // Connector channel: outbound WSS from the user machine. `d` is a public
    // device identifier, not a secret; the credential is the first frame.
    if (path === '/connector/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'websocket required' }, 400);
      }
      const deviceId = url.searchParams.get('d') ?? '';
      if (!deviceId) return json({ error: 'missing device id' }, 400);
      const stub = env.CONNECTOR_HUB.get(env.CONNECTOR_HUB.idFromName(`device:${deviceId}`));
      // Forward to the DO's internal path; the (public) device id rides as a
      // header so the DO can tag the hibernatable socket correctly from the
      // start (tags are immutable). The credential is never in the URL.
      const headers = new Headers(request.headers);
      headers.set('x-connector-device-id', deviceId);
      return stub.fetch(new Request(`https://do/connector-ws${url.search}`, { headers }));
    }

    // Browser-side session gate (spike stand-in for the host-only cookie bridge package).
    const sessionOk =
      !!env.CONNECTOR_SESSION_SECRET && request.headers.get('x-zcode-session') === env.CONNECTOR_SESSION_SECRET;

    // Single-use WS ticket minting (header-authed, ticket returned in body).
    if (path === '/v1/ticket' && request.method === 'POST') {
      if (!sessionOk) return json({ error: 'unauthorized' }, 401);
      const body = (await request.json().catch(() => ({}))) as { deviceId?: string };
      if (!body.deviceId) return json({ error: 'missing deviceId' }, 400);
      const ticket = randomToken(24);
      const stub = env.CONNECTOR_HUB.get(env.CONNECTOR_HUB.idFromName(`device:${body.deviceId}`));
      const res = await stub.fetch('https://do/internal/ticket', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ticketHash: await sha256Hex(ticket), expiresAt: Date.now() + 120_000 }),
      });
      if (!res.ok) return json({ error: 'ticket_failed' }, res.status);
      return json({ ticket, expiresInSec: 120 });
    }

    // Browser proxy: /g/<deviceId>/<relay path...>
    const match = path.match(/^\/g\/([^/]+)(\/.*)?$/);
    if (match) {
      const deviceId = match[1]!;
      const relayPath = `${match[2] ?? '/'}${url.search}`;
      const stub = env.CONNECTOR_HUB.get(env.CONNECTOR_HUB.idFromName(`device:${deviceId}`));
      const upgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';
      if (upgrade) {
        // No ticket at upgrade time: the client presents a single-use ticket
        // as its first frame (see DO). Forward the original upgrade request
        // (path rewritten) so the 101 pair propagates back through the Worker.
        const headers = new Headers(request.headers);
        headers.set('x-connector-relay-path', relayPath);
        return stub.fetch(new Request('https://do/browser-ws', { headers }));
      }
      if (!sessionOk) return json({ error: 'unauthorized' }, 401);
      const bodyB64 = request.method === 'GET' || request.method === 'HEAD'
        ? ''
        : b64encode(new Uint8Array(await request.arrayBuffer()));
      const headers: Record<string, string> = {};
      request.headers.forEach((v, k) => {
        if (!['host', 'connection', 'x-zcode-session'].includes(k.toLowerCase())) headers[k] = v;
      });
      return stub.fetch('https://do/browser-http', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: request.method, path: relayPath, headers, bodyB64 }),
      });
    }

    if (path === '/healthz') return json({ ok: true, service: 'zcode-connector-spike-spike' });
    return json({ error: 'not_found', path }, 404);
  },
};

interface PendingHttp {
  resolve: (r: Response) => void;
}

export class ConnectorHub implements DurableObject {
  private pendingHttp = new Map<string, PendingHttp>();

  constructor(private state: DurableObjectState, private env: Env) {
    void this.env;
    this.state.blockConcurrencyWhile(async () => {
      this.state.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS devices (
           device_id TEXT PRIMARY KEY,
           token_hash TEXT NOT NULL,
           revoked INTEGER NOT NULL DEFAULT 0,
           name TEXT NOT NULL DEFAULT '',
           created_at INTEGER NOT NULL
         )`,
      );
      this.state.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS tickets (
           ticket_hash TEXT PRIMARY KEY,
           expires_at INTEGER NOT NULL
         )`,
      );
    });
  }

  private connectorTag(deviceId: string): string {
    return `${CONNECTOR_TAG_PREFIX}${deviceId}`;
  }

  private connectorSocket(deviceId: string): WebSocket | undefined {
    // Only authenticated sockets may receive streams; if a stale socket
    // lingers after a reconnect, prefer the most recently connected one.
    let best: WebSocket | undefined;
    let bestAt = -1;
    for (const ws of this.state.getWebSockets(this.connectorTag(deviceId))) {
      const a = ws.deserializeAttachment() as
        | { authed?: boolean; connectedAt?: number } | null;
      if (a?.authed && (a.connectedAt ?? 0) >= bestAt) {
        best = ws;
        bestAt = a.connectedAt ?? 0;
      }
    }
    return best;
  }

  private deviceRow(deviceId: string): { token_hash: string; revoked: number } | undefined {
    const cur = this.state.storage.sql.exec(
      'SELECT token_hash, revoked FROM devices WHERE device_id = ?',
      deviceId,
    );
    return cur.toArray()[0] as { token_hash: string; revoked: number } | undefined;
  }

  /** The DO instance is per-device, so its table holds exactly its device. */
  private onlyDeviceRow(): { device_id: string; revoked: number } | undefined {
    return this.state.storage.sql.exec(
      'SELECT device_id, revoked FROM devices LIMIT 1',
    ).toArray()[0] as { device_id: string; revoked: number } | undefined;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/internal/enroll' && request.method === 'POST') {
      const body = (await request.json()) as { deviceId: string; tokenHash: string; name: string };
      this.state.storage.sql.exec(
        'INSERT INTO devices (device_id, token_hash, revoked, name, created_at) VALUES (?, ?, 0, ?, ?)',
        body.deviceId,
        body.tokenHash,
        body.name,
        Date.now(),
      );
      return json({ ok: true });
    }

    if (url.pathname === '/internal/revoke' && request.method === 'POST') {
      const deviceId = request.headers.get('x-connector-device-id') ?? '';
      if (deviceId) {
        this.state.storage.sql.exec(
          'UPDATE devices SET revoked = 1 WHERE device_id = ?',
          deviceId,
        );
        for (const ws of this.state.getWebSockets(this.connectorTag(deviceId))) {
          try { ws.close(4403, 'revoked'); } catch { /* already closed */ }
        }
      }
      return json({ ok: true });
    }

    if (url.pathname === '/internal/ticket' && request.method === 'POST') {
      const body = (await request.json()) as { ticketHash: string; expiresAt: number };
      // Prune expired tickets opportunistically (one statement, not per frame).
      this.state.storage.sql.exec('DELETE FROM tickets WHERE expires_at < ?', Date.now());
      this.state.storage.sql.exec(
        'INSERT INTO tickets (ticket_hash, expires_at) VALUES (?, ?)',
        body.ticketHash,
        body.expiresAt,
      );
      return json({ ok: true });
    }

    if (url.pathname === '/connector-ws') {
      const deviceId = request.headers.get('x-connector-device-id') ?? '';
      if (!deviceId) return json({ error: 'missing device id' }, 400);
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as WebSocket[];
      this.state.acceptWebSocket(server!, [this.connectorTag(deviceId)]);
      server!.serializeAttachment({ authed: false, deviceId, connectedAt: Date.now() });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/browser-ws') {
      const relayPath = request.headers.get('x-connector-relay-path') ?? '/';

      // The DO instance is per-device; find its deviceId from its own table.
      const dev = this.onlyDeviceRow();
      if (!dev) return json({ error: 'unknown_device' }, 404);
      if (dev.revoked) return json({ error: 'device_revoked' }, 403);
      const connector = this.connectorSocket(dev.device_id);
      if (!connector) return json({ error: 'connector_offline' }, 503);

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as WebSocket[];
      const streamId = crypto.randomUUID();
      this.state.acceptWebSocket(server!, [`${BROWSER_TAG_PREFIX}${streamId}`]);
      // Ticket is presented as the first frame (see webSocketMessage); until
      // then the stream is not opened upstream and nothing is forwarded.
      server!.serializeAttachment({
        deviceId: dev.device_id, streamId, relayPath, ticketDeadline: Date.now() + 10_000,
      });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/browser-http' && request.method === 'POST') {
      const body = (await request.json()) as {
        method: string; path: string; headers: Record<string, string>; bodyB64: string;
      };
      const dev = this.onlyDeviceRow();
      if (!dev) return json({ error: 'unknown_device' }, 404);
      if (dev.revoked) return json({ error: 'device_revoked' }, 403);
      const connector = this.connectorSocket(dev.device_id);
      if (!connector) return json({ error: 'connector_offline' }, 503);

      const streamId = crypto.randomUUID();
      const responsePromise = new Promise<Response>((resolve) => {
        this.pendingHttp.set(streamId, { resolve });
      });
      connector.send(JSON.stringify({
        t: 'http-req', id: streamId, method: body.method, path: body.path,
        headers: body.headers, bodyB64: body.bodyB64,
      }));
      // Fail closed instead of hanging a browser request forever.
      const timeout = new Promise<Response>((resolve) => {
        setTimeout(() => resolve(json({ error: 'connector_timeout' }, 504)), 30_000);
      });
      const result = await Promise.race([responsePromise, timeout]);
      this.pendingHttp.delete(streamId);
      return result;
    }

    return json({ error: 'not_found' }, 404);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);

    // Socket class is distinguished by attachment shape: browser sockets
    // carry {deviceId, streamId}; connector sockets carry {authed, deviceId}.
    const socketAttach = ws.deserializeAttachment() as
      | { authed?: boolean; deviceId?: string; streamId?: string; relayPath?: string; ticketDeadline?: number; ticketDone?: boolean } | null;
    if (socketAttach?.streamId) {
      if (!socketAttach.ticketDone) {
        // First browser frame must present a single-use ticket minted by
        // POST /v1/ticket. Nothing is forwarded upstream before this passes.
        const presented = typeof message === 'string' && message.startsWith('connector-ticket:')
          ? message.slice('connector-ticket:'.length)
          : '';
        const ticketHash = presented ? await sha256Hex(presented) : '';
        const cur = this.state.storage.sql.exec(
          'SELECT expires_at FROM tickets WHERE ticket_hash = ?',
          ticketHash,
        );
        const row = cur.toArray()[0] as { expires_at: number } | undefined;
        // Single-use: consume immediately, valid or not.
        if (ticketHash) {
          this.state.storage.sql.exec('DELETE FROM tickets WHERE ticket_hash = ?', ticketHash);
        }
        const withinDeadline = Date.now() <= (socketAttach.ticketDeadline ?? 0);
        if (!row || row.expires_at < Date.now() || !withinDeadline) {
          try { ws.close(4401, 'unauthorized'); } catch { /* ignore */ }
          return;
        }
        ws.serializeAttachment({ ...socketAttach, ticketDone: true });
        const connector = this.connectorSocket(socketAttach.deviceId ?? '');
        if (!connector) {
          try { ws.close(1011, 'connector offline'); } catch { /* ignore */ }
          return;
        }
        connector.send(JSON.stringify({
          t: 'open', id: socketAttach.streamId, kind: 'ws', path: socketAttach.relayPath ?? '/',
        }));
        return;
      }
      const connector = this.connectorSocket(socketAttach.deviceId ?? '');
      if (!connector) return;
      const bytes = typeof message === 'string'
        ? new TextEncoder().encode(message)
        : new Uint8Array(message);
      connector.send(JSON.stringify({
        t: 'ws-data', id: socketAttach.streamId,
        kind: typeof message === 'string' ? 'text' : 'bin',
        dataB64: b64encode(bytes),
      }));
      return;
    }

    // Connector side: control + data.
    let msg: ControlMessage;
    try { msg = JSON.parse(text) as ControlMessage; } catch { return; }

    if (msg.t === 'auth') {
      const deviceId = msg.deviceId ?? '';
      const row = this.deviceRow(deviceId);
      const presentedHash = msg.token ? await sha256Hex(msg.token) : '';
      const ok = !!row && row.revoked === 0 && timingSafeEqual(presentedHash, row.token_hash);
      if (!ok) {
        ws.send(JSON.stringify({ t: 'auth-fail' }));
        try { ws.close(4401, 'unauthorized'); } catch { /* ignore */ }
        return;
      }
      ws.serializeAttachment({ authed: true, deviceId, connectedAt: Date.now() });
      ws.send(JSON.stringify({ t: 'auth-ok' }));
      return;
    }

    const attach = ws.deserializeAttachment() as { authed?: boolean; deviceId?: string } | null;
    if (!attach?.authed) {
      try { ws.close(4401, 'unauthorized'); } catch { /* ignore */ }
      return;
    }

    if (msg.t === 'http-resp' && msg.id) {
      const pending = this.pendingHttp.get(msg.id);
      if (pending) {
        const headers = new Headers(msg.headers ?? {});
        const body = msg.bodyB64 ? b64decode(msg.bodyB64) : new Uint8Array(0);
        pending.resolve(new Response(body, { status: msg.status ?? 502, headers }));
      }
      return;
    }

    if (msg.t === 'ws-data' && msg.id) {
      const browser = this.state.getWebSockets(`${BROWSER_TAG_PREFIX}${msg.id}`)[0];
      if (!browser) return;
      const bytes = b64decode(msg.dataB64 ?? '');
      if (msg.kind === 'text') browser.send(new TextDecoder().decode(bytes));
      else browser.send(bytes);
      return;
    }

    if (msg.t === 'ws-close' && msg.id) {
      const browser = this.state.getWebSockets(`${BROWSER_TAG_PREFIX}${msg.id}`)[0];
      try { browser?.close(1000, 'upstream closed'); } catch { /* ignore */ }
      return;
    }
    // 'pong' and unknown frames: ignore (no storage writes per frame).
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const attach = ws.deserializeAttachment() as
      | { authed?: boolean; deviceId?: string; streamId?: string } | null;
    if (attach?.streamId && attach.deviceId) {
      const connector = this.connectorSocket(attach.deviceId);
      try { connector?.send(JSON.stringify({ t: 'ws-close', id: attach.streamId })); } catch { /* ignore */ }
      return;
    }
    if (attach?.authed && attach.deviceId) {
      // Connector went away: close its browser streams (fail closed).
      for (const b of this.state.getWebSockets()) {
        const a = b.deserializeAttachment() as { deviceId?: string; streamId?: string } | null;
        if (a?.deviceId === attach.deviceId && a.streamId) {
          try { b.close(1011, 'connector offline'); } catch { /* ignore */ }
        }
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
