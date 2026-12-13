/* A demo flight for anyone without a simulator running: KSFO 28R → KLAX 25L,
 * about an hour of flying played back in a few minutes. DemoFeed has the same
 * interface as LiveFeed and sends the same frames the relay sends, so every
 * screen that follows a real flight shows the demo through its normal path.
 * Frames carry demo: true so nothing mistakes them for the pilot's own flight.
 */
import { dispatchLive } from './live.js';

const NM_PER_DEG = 60;
const CRUISE = 34000;
const PLAY_SECONDS = 210;

// Runway ends from OurAirports; the rest is a plausible coastal routing.
const WAYPOINTS = [
  [37.613538, -122.35716],  // KSFO 28R threshold
  [37.628742, -122.39341],  // KSFO 10L end
  [37.668, -122.505],
  [37.52, -122.66],
  [36.6, -121.95],
  [35.3, -120.7],
  [34.45, -119.7],
  [34.25, -118.75],
  [34.12, -118.0],
  [33.968, -118.085],       // 15 nm final, on the 25L centreline
  [33.9475, -118.283],      // 5 nm final
  [33.937371, -118.3827],   // KLAX 25L threshold
  [33.933659, -118.419074], // KLAX 7R end
];
const TAKEOFF_AT = 0.9;   // nm from the threshold where the wheels leave the runway
const ROLLOUT = 1.2;      // nm of runway used after touchdown

const toRad = d => d * Math.PI / 180;
const toDeg = r => r * 180 / Math.PI;
function distanceNm(a, b) {
  const dLat = toRad(b[0] - a[0]), dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * Math.asin(Math.sqrt(h)) * NM_PER_DEG * 180 / Math.PI;
}
function bearing(a, b) {
  const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
  const x = Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) - Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}
// Rounded turns between the airborne legs; the runways stay straight.
function smooth(points, rounds = 5) {
  let p = points;
  for (let r = 0; r < rounds; r += 1) {
    const out = [p[0], p[1]];
    for (let i = 1; i < p.length - 3; i += 1) {
      const [a, b] = [p[i], p[i + 1]];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(p[p.length - 3], p[p.length - 2], p[p.length - 1]);
    p = out;
  }
  return p;
}

/** The whole flight as one sample per simulated second. Exported for the tests. */
export function buildDemoFlight() {
  const path = smooth(WAYPOINTS);
  const cum = [0];
  for (let i = 1; i < path.length; i += 1) cum.push(cum[i - 1] + distanceNm(path[i - 1], path[i]));
  const total = cum[cum.length - 1];
  const touchdown = total - ROLLOUT;
  const at = d => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i += 1;
    const f = Math.min(1, Math.max(0, (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1)));
    const a = path[i - 1], b = path[i];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  // Climb about 330 ft/nm, descend on a 3° path (about 318 ft/nm), whichever is lower.
  const altAt = d => (d <= TAKEOFF_AT || d >= touchdown ? 0 : Math.min(CRUISE, (d - TAKEOFF_AT) * 330, (touchdown - d) * 318));
  const speedAt = (d, alt) => {
    if (d < TAKEOFF_AT) return 20 + 130 * Math.sqrt(d / TAKEOFF_AT);
    if (d >= touchdown) return Math.max(15, 135 * (1 - (d - touchdown) / ROLLOUT));
    if (alt < 3000) return 140 + (d < total / 2 ? alt / 30 : 0);
    if (alt < 10000) return 250;
    return 250 + (alt - 10000) / (CRUISE - 10000) * 200;
  };

  const samples = [];
  let d = 0, t = 0, lastHdg = bearing(path[0], path[1]);
  while (d < total) {
    const alt = altAt(d);
    const gs = speedAt(d, alt);
    const pos = at(d);
    const ahead = at(Math.min(total, d + 0.3));
    const hdg = d + 0.3 < total ? bearing(pos, ahead) : lastHdg;
    const turn = ((hdg - lastHdg + 540) % 360) - 180; // degrees this second
    lastHdg = hdg;
    const step = gs / 3600;
    const vs = (altAt(d + step) - alt) * 60;
    samples.push({ t, d, lat: pos[0], lon: pos[1], alt, gs, hdg, turn, vs });
    d += step; t += 1;
  }
  return { samples, total, touchdownNm: touchdown, takeoffNm: TAKEOFF_AT, seconds: t };
}

export class DemoFeed {
  constructor({ onState, onStatus } = {}) {
    this.onState = onState || (() => {});
    this.onStatus = onStatus || (() => {});
    this.timer = null;
  }

  start() {
    if (this.timer) return;
    const flight = buildDemoFlight();
    const { samples, total, touchdownNm } = flight;
    const speed = samples.length / PLAY_SECONDS;
    const began = Date.now();
    const track = [];
    this.onStatus({ state: 'connected', detail: 'Demo flight' });
    const tick = () => {
      const i = Math.min(samples.length - 1, Math.floor((Date.now() - began) / 1000 * speed));
      const s = samples[i];
      const onGround = s.alt <= 0;
      const landed = s.d >= touchdownNm;
      const phase = !onGround ? 'AIRBORNE' : landed ? (i === samples.length - 1 ? 'PARKED' : 'LANDED') : 'TAXI';
      const remainingNm = Math.max(0, total - s.d);
      const etaMinutes = Math.round((samples.length - 1 - i) / 60);
      const bank = onGround ? 0 : Math.max(-30, Math.min(30, toDeg(Math.atan(s.turn * s.gs / 1091))));
      const pitch = onGround ? 0 : 2.5 + toDeg(Math.atan(s.vs / (Math.max(s.gs, 1) * 101.27)));
      if (i % 30 === 0 || i === samples.length - 1) track.push([s.lat, s.lon, Math.round(s.alt), Date.now(), Math.round(s.alt)]);
      if (i % 30 === 0) this.emit({ type: 'track', demo: true, track: { flightId: 'demo', points: track.slice() } });
      this.emit({
        type: 'state', demo: true, stale: false, updatedAt: Date.now(),
        snapshot: {
          flightId: 'demo', source: 'demo', callsign: 'DEMO1', phase, onGround,
          telemetry: {
            lat: s.lat, lon: s.lon, alt: Math.round(s.alt + 13), agl: Math.round(s.alt), gs: phase === 'PARKED' ? 0 : Math.round(s.gs),
            ias: Math.round(s.gs / (1 + s.alt / 1000 * 0.018)), tas: Math.round(s.gs), hdg: Math.round(s.hdg), hdgMag: Math.round((s.hdg - 13 + 360) % 360),
            trk: Math.round(s.hdg), vs: Math.round(s.vs), bank: Math.round(bank), pitch: Math.round(pitch * 10) / 10,
            windDir: 300, windSpd: s.alt > 20000 ? 45 : 12, oat: Math.round(15 - s.alt / 1000 * 2), ts: Date.now(),
          },
          aircraft: { type: 'Airbus A320', icao: 'A320', registration: 'DEMO', name: 'Demo flight' },
          route: { dep: 'KSFO', dest: 'KLAX', cruiseAlt: CRUISE, progress: Math.round(s.d / total * 1000) / 1000, distanceNm: Math.round(total), remainingNm: Math.round(remainingNm), etaMinutes },
        },
      });
      if (i === samples.length - 1) this.stop(true);
    };
    tick();
    this.timer = setInterval(tick, 1000);
  }

  emit(frame) {
    this.onState(frame);
    dispatchLive(frame);
  }

  stop(finished = false) {
    clearInterval(this.timer);
    this.timer = null;
    if (finished) this.onStatus({ state: 'connected', detail: 'Demo flight complete' });
  }
}
