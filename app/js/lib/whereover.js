// What the aircraft is over: country and continent from the bundled Natural Earth
// outlines (js/data/world.js), or the sea/ocean by region when no country holds the
// point. Pure and offline; the world object is passed in.

const boxes = new WeakMap();

// Bounding boxes per country ring, built once per world object.
function index(world) {
  let ix = boxes.get(world);
  if (ix) return ix;
  ix = (world.countries || []).map(c => (c.p || []).map(r => {
    let x0 = 180, x1 = -180, y0 = 90, y1 = -90;
    for (let i = 0; i < r.length; i += 2) {
      if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i];
      if (r[i + 1] < y0) y0 = r[i + 1]; if (r[i + 1] > y1) y1 = r[i + 1];
    }
    return [x0, y0, x1, y1];
  }));
  boxes.set(world, ix);
  return ix;
}

function inRing(r, x, y) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Seas the 1:110m labels place too far from their edges, as boxes [w, s, e, n].
const SEAS = [
  ['Mediterranean Sea', -6, 30, 36.5, 46], ['Gulf of Mexico', -98, 18, -81, 31],
  ['Caribbean Sea', -88, 9, -60, 22], ['North Sea', -4, 51, 9, 61], ['Baltic Sea', 10, 53, 30, 66],
  ['Red Sea', 32, 12, 44, 30], ['Persian Gulf', 47, 23, 57, 31], ['Black Sea', 27, 40.5, 42, 47],
  ['Hudson Bay', -95, 51, -76, 65], ['English Channel', -6, 48.5, 2, 51.2],
];

function ocean(lat, lon) {
  if (lat >= 66) return 'Arctic Ocean';
  if (lat <= -60) return 'Southern Ocean';
  const west = lat >= 30 ? -82 : lat >= 16 ? -98 : lat >= 9 ? -84 : lat >= -55 ? -70 : -68;
  if (lon >= west && lon <= 20) return (lat >= 0 ? 'North' : 'South') + ' Atlantic Ocean';
  if ((lon > 20 && lon <= 100 && lat < 30) || (lon > 100 && lon <= 147 && lat < -8)) return 'Indian Ocean';
  return (lat >= 0 ? 'North' : 'South') + ' Pacific Ocean';
}

const gc = (a, b, c, d) => {
  const R = Math.PI / 180, h = Math.sin((c - a) * R / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin((d - b) * R / 2) ** 2;
  return 2 * Math.asin(Math.sqrt(h)) / R; // degrees of arc
};

/** { kind:'land', country, continent } or { kind:'water', name }. */
export function whereOver(world, lat, lon) {
  if (!world || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const ix = index(world), cs = world.countries || [];
  for (let k = 0; k < cs.length; k++) {
    const rings = cs[k].p || [], bb = ix[k];
    for (let i = 0; i < rings.length; i++) {
      const b = bb[i];
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      if (inRing(rings[i], lon, lat)) return { kind: 'land', country: cs[k].n, continent: cs[k].c || '' };
    }
  }
  for (const [n, w, s, e, nn] of SEAS) if (lon >= w && lon <= e && lat >= s && lat <= nn) return { kind: 'water', name: n };
  let sea = null, best = 5; // a named sea within about 300 nm of its label
  for (const o of world.oceans || []) if (o.r === 1) { const d = gc(lat, lon, o.y, o.x); if (d < best) { best = d; sea = o.n; } }
  return { kind: 'water', name: sea || ocean(lat, lon) };
}
