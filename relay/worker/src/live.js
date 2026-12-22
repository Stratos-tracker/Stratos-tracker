/**
 * One live flight per pilot.
 *
 * Each account gets its own Durable Object instance, so the WebSocket fan-out is
 * naturally scoped: a socket only ever receives the snapshot belonging to the
 * account it was opened for, and there is no topic for a client to guess. The
 * Worker authenticates the request and derives the instance name from the user
 * id before it forwards the upgrade, so this object never sees a client-supplied
 * identity.
 *
 * The object uses the WebSocket hibernation API: sockets are accepted by the
 * runtime and survive eviction without a keep-alive bill, and the last snapshot
 * is checkpointed to storage so a cold instance still answers a new viewer.
 *
 * The PC keeps one socket open and sends a small JSON snapshot every few seconds,
 * broadcast to however many phones and tablets are watching. Twenty messages on a
 * socket count as one request towards the daily limit, so a flight costs almost
 * nothing; the same snapshot over HTTP (/ingest) costs a whole request each time. Everything here is ephemeral by design;
 * the durable record of a finished flight lives in D1 (`flights`).
 */

const MAX_SNAPSHOT_BYTES = 32 * 1024;
const PERSIST_EVERY_MS = 30 * 1000;
// The map polls every 15 s and moves aircraft along by itself for 45 s.
export const PUBLIC_EVERY_MS = 30 * 1000;
const PUBLISHER = 'publisher';
const MAX_PUBLISH_CHARS = 128 * 1024;
// A publisher signs in again this often, so a revoked session stops publishing.
const PUBLISHER_TTL_MS = 60 * 60 * 1000;
const STALE_AFTER_MS = 20 * 1000;
const SNAPSHOT_KEY = 'snapshot';
const TRACK_KEY = 'track';
const MAX_TRACK_POINTS = 1500;
const BRIDGES_KEY = 'bridges';
const BRIDGE_TTL_MS = 2 * 60 * 1000;
const MAX_BRIDGES = 8;
export const USER_HEADER = 'x-stratos-live-user';

/** True for a loopback, link-local or RFC1918 hostname, the only places a bridge
 * can legitimately live. A presence record is not allowed to point a tablet at
 * an arbitrary internet address. */
function privateHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true;
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 10
    || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

/** Validate and normalise one bridge presence report from the PC. */
export function cleanBridgePresence(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Expected a bridge object');
  }
  const id = String(body.id || '').trim().slice(0, 64);
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) throw new Error('A bridge needs a stable id');
  let url;
  try {
    url = new URL(String(body.url || '').trim());
  } catch (_) {
    throw new Error('That bridge address is not a URL');
  }
  if (url.protocol !== 'http:' || url.username || url.password) {
    throw new Error('A bridge must be a plain private HTTP address');
  }
  if (!privateHost(url.hostname)) throw new Error('A bridge must be on the local network');
  if (!url.port) url.port = '8765';
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('That bridge port is invalid');
  const text = (value, max) => String(value == null ? '' : value).trim().slice(0, max);
  return {
    id,
    url: url.origin,
    name: text(body.name, 60) || 'Stratos PC',
    version: text(body.version, 40),
    simulator: text(body.simulator, 40),
    updatedAt: now,
    expiresAt: now + BRIDGE_TTL_MS,
  };
}

function freshBridges(list, now = Date.now()) {
  return (Array.isArray(list) ? list : [])
    .filter(entry => entry && entry.id && Number(entry.expiresAt) > now)
    .slice(0, MAX_BRIDGES);
}

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Keep only what a viewer draws, with numbers that are numbers. Anything that
 * does not validate is dropped rather than forwarded, so one broken client
 * cannot poison the room.
 */
export function cleanSnapshot(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Expected a snapshot object');
  }
  const num = (value, min, max) => {
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max) return null;
    return Math.round(n * 1000) / 1000;
  };
  const text = (value, max) => String(value == null ? '' : value).trim().slice(0, max);
  const telemetry = body.telemetry && typeof body.telemetry === 'object' ? body.telemetry : {};
  const aircraft = body.aircraft && typeof body.aircraft === 'object' ? body.aircraft : {};
  const route = body.route && typeof body.route === 'object' ? body.route : {};

  const lat = num(telemetry.lat, -90, 90);
  const lon = num(telemetry.lon, -180, 180);
  if (lat == null || lon == null || (Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6)) {
    throw new Error('A live snapshot needs a position');
  }

  const snapshot = {
    ts: Date.now(),
    seenAt: Number.isFinite(Number(telemetry.ts)) ? Math.round(Number(telemetry.ts)) : Date.now(),
    phase: text(body.phase, 24).toUpperCase() || 'AIRBORNE',
    onGround: Boolean(body.onGround),
    callsign: text(body.callsign, 16).toUpperCase(),
    telemetry: {
      lat, lon,
      alt: num(telemetry.alt, -1000, 100000),
      agl: num(telemetry.agl, -1000, 100000),
      // GS, IAS and TAS are separate measurements, as are true heading,
      // magnetic heading and the course over the ground.
      gs: num(telemetry.gs, 0, 1200),
      ias: num(telemetry.ias, 0, 1200),
      tas: num(telemetry.tas, 0, 1200),
      hdg: num(telemetry.hdg, 0, 360),
      hdgMag: num(telemetry.hdgMag, 0, 360),
      trk: num(telemetry.trk, 0, 360),
      vs: num(telemetry.vs, -10000, 10000),
      bank: num(telemetry.bank, -180, 180),
      pitch: num(telemetry.pitch, -90, 90),
      windDir: num(telemetry.windDir, 0, 360),
      windSpd: num(telemetry.windSpd, 0, 250),
      oat: num(telemetry.oat, -90, 60),
    },
    aircraft: {
      type: text(aircraft.type, 40),
      icao: text(aircraft.icao, 8).toUpperCase(),
      registration: text(aircraft.registration, 16).toUpperCase(),
      name: text(aircraft.name, 60),
    },
    route: {
      dep: text(route.dep, 8).toUpperCase(),
      dest: text(route.dest, 8).toUpperCase(),
      cruiseAlt: num(route.cruiseAlt, 0, 100000),
      progress: num(route.progress, 0, 1),
      distanceNm: num(route.distanceNm, 0, 30000),
      remainingNm: num(route.remainingNm, 0, 30000),
      etaMinutes: num(route.etaMinutes, 0, 3000),
    },
    source: text(body.source, 24),
    // The bridge's own id for this flight, so a viewer knows when a new one starts.
    flightId: text(body.flightId, 64),
  };

  if (JSON.stringify(snapshot).length > MAX_SNAPSHOT_BYTES) throw new Error('Snapshot too large');
  return snapshot;
}

/**
 * The flown path the bridge has recorded since the gate, as it sends it about
 * once a minute: [lat, lon, altFt, timeMs, aglFt|null], oldest first. Points
 * that do not validate are dropped; a longer path keeps its newest points.
 */
export function cleanTrack(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.points)) throw new Error('Expected a track');
  const num = (v, min, max) => (v != null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : null);
  const points = [];
  for (const p of body.points.slice(-MAX_TRACK_POINTS)) {
    if (!Array.isArray(p)) continue;
    const lat = num(p[0], -90, 90), lon = num(p[1], -180, 180), t = num(p[3], 0, 1e14);
    if (lat == null || lon == null || t == null) continue;
    points.push([Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, Math.round(num(p[2], -1000, 100000) || 0), Math.round(t), num(p[4], -1000, 100000)]);
  }
  return { flightId: String(body.flightId == null ? '' : body.flightId).trim().slice(0, 64), points, updatedAt: Date.now() };
}

/** The fields of a live snapshot that an opted-in pilot shares on the public map, or null. */
export function publicLiveRow(snap) {
  const t = snap && snap.telemetry, n = v => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const lat = n(t && t.lat), lon = n(t && t.lon);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const s = (v, max) => String(v || '').replace(/[^\w\- ]/g, '').slice(0, max).toUpperCase();
  const a = snap.aircraft || {}, r = snap.route || {};
  return { callsign: s(snap.callsign, 16), type: s(a.icao || a.type, 8), dep: s(r.dep, 8), dest: s(r.dest, 8),
    lat, lon, alt: n(t.alt), gs: n(t.gs), hdg: n(t.trk != null ? t.trk : t.hdg) };
}

/** Put an opted-in pilot on the public Stratos traffic layer, at most once per PUBLIC_EVERY_MS. */
export async function savePublicLive(db, userId, snapshot, now = Date.now()) {
  const row = publicLiveRow(snapshot);
  if (!row) return;
  await db.prepare(
    `INSERT INTO live_public (user_id, callsign, type, dep, dest, lat, lon, alt, gs, hdg, updated_at)
     SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM users WHERE id = ? AND json_extract(prefs, '$.publicLive') = 1
     ON CONFLICT(user_id) DO UPDATE SET callsign = excluded.callsign, type = excluded.type, dep = excluded.dep,
       dest = excluded.dest, lat = excluded.lat, lon = excluded.lon, alt = excluded.alt, gs = excluded.gs,
       hdg = excluded.hdg, updated_at = excluded.updated_at
     WHERE live_public.updated_at < ?`,
  ).bind(row.callsign, row.type, row.dep, row.dest, row.lat, row.lon, row.alt, row.gs, row.hdg, now, userId, now - PUBLIC_EVERY_MS + 1000).run();
}

export class AccountLive {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.snapshot = null;
    this.updatedAt = 0;
    this.lastPersist = 0;
    this.lastPublic = 0;
    this.bridges = [];
    this.track = null;
    // Keep-alives are answered by the runtime: free, and without waking this object.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
    this.ready = state.blockConcurrencyWhile(async () => {
      this.track = (await state.storage.get(TRACK_KEY)) || null;
      const saved = await state.storage.get(SNAPSHOT_KEY);
      if (saved && saved.snapshot) {
        this.snapshot = saved.snapshot;
        this.updatedAt = Number(saved.updatedAt) || 0;
      }
      this.bridges = freshBridges(await state.storage.get(BRIDGES_KEY));
    });
  }

  /** The viewers' sockets; a PC that publishes is not a viewer. */
  sockets() {
    return this.state.getWebSockets().filter(socket => socket.readyState === 1 && !socket.deserializeAttachment());
  }

  /** Tell the PC how many are watching: it sends more often while somebody is. */
  tellPublishers() {
    const viewers = this.presence();
    for (const socket of this.state.getWebSockets(PUBLISHER)) {
      try { socket.send(JSON.stringify({ type: 'viewers', viewers })); } catch (_) { /* closing */ }
    }
  }

  async acceptSnapshot(body) {
    this.snapshot = cleanSnapshot(body);
    this.updatedAt = this.snapshot.ts;
    const sent = this.broadcast({ type: 'snapshot', ...this.payload() });
    await this.persist();
    return sent;
  }

  async acceptTrack(body) {
    this.track = cleanTrack(body);
    await this.state.storage.put(TRACK_KEY, this.track);
    this.broadcast({ type: 'track', track: this.track });
    return this.track.points.length;
  }

  broadcast(message) {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    let sent = 0;
    for (const socket of this.sockets()) {
      try {
        socket.send(text);
        sent++;
      } catch (_) { /* a socket that closed mid-send is simply gone */ }
    }
    return sent;
  }

  presence() {
    return this.sockets().length;
  }

  /** The live state; `withTrack` adds the flown path, sent on connect and once a minute, not every second. */
  payload(withTrack = false) {
    return {
      ...(withTrack ? { track: this.track } : {}),
      ok: true,
      live: Boolean(this.snapshot),
      stale: !this.snapshot || Date.now() - this.updatedAt > STALE_AFTER_MS,
      updatedAt: this.updatedAt,
      viewers: this.presence(),
      snapshot: this.snapshot,
    };
  }

  async persist() {
    const now = Date.now();
    if (now - this.lastPersist < PERSIST_EVERY_MS) return;
    this.lastPersist = now;
    try {
      await this.state.storage.put(SNAPSHOT_KEY, { snapshot: this.snapshot, updatedAt: this.updatedAt });
    } catch (_) { /* storage pressure must not break the live feed */ }
  }

  async persistBridges() {
    try {
      await this.state.storage.put(BRIDGES_KEY, this.bridges);
    } catch (_) { /* presence is best-effort; it will be re-posted */ }
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    // The Worker forwards the original URL (/api/live/ws, /api/live/ingest, …),
    // so routes match on the tail. Only this object's own instance is reachable
    // from the Worker, and the instance is picked from the authenticated user.
    const path = url.pathname;
    const is = suffix => path === suffix || path.endsWith(suffix);

    if (is('/ws')) {
      if (String(request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') {
        return json(426, { ok: false, error: 'Expected a WebSocket upgrade' });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      if (url.searchParams.get('role') === 'publish') {
        this.state.acceptWebSocket(server, [PUBLISHER]);
        server.serializeAttachment({ userId: request.headers.get(USER_HEADER) || '', since: Date.now() });
        server.send(JSON.stringify({ type: 'publishing', viewers: this.presence() }));
        return new Response(null, { status: 101, webSocket: client });
      }
      this.state.acceptWebSocket(server);
      this.tellPublishers();
      try {
        server.send(JSON.stringify({ type: 'state', ...this.payload(true) }));
      } catch (_) { /* the client will ask for a snapshot instead */ }
      return new Response(null, { status: 101, webSocket: client });
    }

    if (is('/snapshot')) {
      return json(200, this.payload(true));
    }

    if (is('/track') && request.method === 'POST') {
      try {
        return json(200, { ok: true, points: await this.acceptTrack(await request.json()) });
      } catch (error) {
        return json(400, { ok: false, error: error.message });
      }
    }

    if (is('/bridge/presence') && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch (_) {
        return json(400, { ok: false, error: 'Invalid JSON' });
      }
      let bridge;
      try {
        bridge = cleanBridgePresence(body);
      } catch (error) {
        return json(400, { ok: false, error: error.message });
      }
      this.bridges = [bridge, ...freshBridges(this.bridges).filter(entry => entry.id !== bridge.id)]
        .slice(0, MAX_BRIDGES);
      await this.persistBridges();
      return json(200, { ok: true, bridge });
    }

    if (is('/bridge/discover') && request.method === 'GET') {
      const before = this.bridges.length;
      this.bridges = freshBridges(this.bridges);
      if (this.bridges.length !== before) await this.persistBridges();
      return json(200, { ok: true, bridges: this.bridges });
    }

    if (is('/ingest') && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch (_) {
        return json(400, { ok: false, error: 'Invalid JSON' });
      }
      let sent;
      try {
        sent = await this.acceptSnapshot(body);
      } catch (error) {
        return json(400, { ok: false, error: error.message });
      }
      return json(200, { ok: true, updatedAt: this.updatedAt, viewers: sent });
    }

    if (is('/clear') && request.method === 'POST') {
      this.snapshot = null;
      this.updatedAt = 0;
      this.track = null;
      await this.state.storage.delete(TRACK_KEY);
      this.broadcast({ type: 'state', ...this.payload(true) });
      await this.state.storage.put(SNAPSHOT_KEY, { snapshot: null, updatedAt: 0 });
      return json(200, { ok: true });
    }

    return json(404, { ok: false, error: 'Not found' });
  }

  async publisherMessage(socket, publisher, message) {
    if (Date.now() - publisher.since > PUBLISHER_TTL_MS) {
      socket.close(4000, 'sign in again');
      return;
    }
    if (typeof message !== 'string' || message.length > MAX_PUBLISH_CHARS) return;
    let frame = null;
    try { frame = JSON.parse(message); } catch (_) { return; }
    try {
      if (frame && frame.type === 'track') await this.acceptTrack(frame.track);
      if (!frame || frame.type !== 'ingest') return;
      await this.acceptSnapshot(frame.snapshot);
    } catch (error) {
      try { socket.send(JSON.stringify({ type: 'error', error: error.message })); } catch (_) { /* closing */ }
      return;
    }
    if (Date.now() - this.lastPublic < PUBLIC_EVERY_MS) return;
    this.lastPublic = Date.now();
    try {
      await savePublicLive(this.env.DB, publisher.userId, this.snapshot);
    } catch (error) {
      console.error('public traffic row:', error && error.message); // the pilot's own live view is unaffected
    }
  }

  async webSocketMessage(socket, message) {
    await this.ready;
    const publisher = socket.deserializeAttachment();
    if (publisher) {
      await this.publisherMessage(socket, publisher, message);
      return;
    }
    // The server drives every update. A client asks for the current state once
    // it is open (a send from inside the upgrade handler can race the 101).
    if (typeof message !== 'string' || message.length > 200) return;
    let parsed = null;
    try { parsed = JSON.parse(message); } catch (_) { return; }
    if (!parsed) return;
    if (parsed.type === 'hello') {
      try { socket.send(JSON.stringify({ type: 'state', ...this.payload(true) })); } catch (_) { /* closed */ }
    }
  }

  async webSocketClose(socket, code, reason) {
    try { socket.close(code === 1005 ? 1000 : code, reason); } catch (_) { /* already closed */ }
    this.tellPublishers();
  }

  async webSocketError(socket) {
    try { socket.close(1011, 'socket error'); } catch (_) { /* already closed */ }
  }
}
