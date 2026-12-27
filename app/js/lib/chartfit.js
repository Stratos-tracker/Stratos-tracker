/* Placing a chart on the map from what it prints.
 *
 * A chart PDF carries no coordinates, but it prints the names of the fixes,
 * navaids and runways it shows. Each name the navigation data knows is a pair:
 * where it sits on the sheet and where it is on the ground. A chart drawn to
 * scale maps every pair with one similarity (scale, rotation, offset), so a
 * placement is accepted only when at least three printed names agree on it.
 * A chart that is not to scale cannot satisfy that, and stays off the map.
 */

/** Least-squares similarity world = [a -b; b a]·chart + t, or null. */
export function fitSimilarity(pairs) {
  const n = pairs.length;
  if (n < 2) return null;
  let cx = 0, cy = 0, wx = 0, wy = 0;
  for (const p of pairs) { cx += p.chart[0]; cy += p.chart[1]; wx += p.world[0]; wy += p.world[1]; }
  cx /= n; cy /= n; wx /= n; wy /= n;
  let sxx = 0, sab = 0, sba = 0;
  for (const p of pairs) {
    const x = p.chart[0] - cx, y = p.chart[1] - cy, u = p.world[0] - wx, v = p.world[1] - wy;
    sxx += x * x + y * y; sab += x * u + y * v; sba += x * v - y * u;
  }
  if (!sxx) return null;
  const a = sab / sxx, b = sba / sxx;
  return { a, b, tx: wx - a * cx + b * cy, ty: wy - b * cx - a * cy };
}

/** Where a chart point lands in world units under a fit. */
export function applyFit(fit, x, y) {
  return [fit.a * x - fit.b * y + fit.tx, fit.b * x + fit.a * y + fit.ty];
}

/* Charts with a map are printed with north up, or sideways on the page. */
const MAX_TURN = 6 * Math.PI / 180;
const offSquare = angle => Math.abs(angle - Math.round(angle / (Math.PI / 2)) * Math.PI / 2);
const isRunway = id => /^\d{1,2}[LCR]?$/.test(id);

const normal = text => String(text || '').trim().toUpperCase().replace(/^RWY\s*/, '').replace(/^0+(?=\d)/, '');

/**
 * The placement for one chart, or null.
 * labels: [{ text, x, y }] in sheet units; refs: Map(name -> { lat, lon });
 * project(lat, lon) -> [x, y] world units; metresPerUnit(lat) for the report.
 */
export function fitChart(labels, refs, project, { metresPerUnit = () => 1, minAgree = 3 } = {}) {
  const pairs = [];
  for (const label of Array.isArray(labels) ? labels : []) {
    const ref = refs && refs.get(normal(label.text));
    if (!ref || !Number.isFinite(label.x) || !Number.isFinite(label.y)) continue;
    pairs.push({ ident: normal(label.text), chart: [label.x, label.y], world: project(ref.lat, ref.lon), lat: ref.lat });
  }
  if (pairs.length < minAgree) return null;
  const error = (fit, p) => { const w = applyFit(fit, ...p.chart); return Math.hypot(w[0] - p.world[0], w[1] - p.world[1]); };
  // The sheet's own span decides how close "agreeing" is: 2% of what it covers.
  const spanOf = fit => Math.hypot(fit.a, fit.b) * Math.max(...pairs.map(p => Math.hypot(p.chart[0] - pairs[0].chart[0], p.chart[1] - pairs[0].chart[1])), 1);
  let best = null;
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    if (pairs[i].ident === pairs[j].ident) continue;
    if (Math.hypot(pairs[j].chart[0] - pairs[i].chart[0], pairs[j].chart[1] - pairs[i].chart[1]) < 25) continue;
    const fit = fitSimilarity([pairs[i], pairs[j]]);
    if (!fit) continue;
    const turn = Math.atan2(fit.b, fit.a), ends = isRunway(pairs[i].ident) && isRunway(pairs[j].ident);
    // Fixes printed at an odd angle are the side view's; an airport diagram can be turned any way.
    if (!ends && Math.abs(turn) > 15 * Math.PI / 180 && offSquare(turn) > MAX_TURN) continue;
    const gate = spanOf(fit) * 0.02;
    const agree = pairs.filter(p => error(fit, p) <= gate);
    if (new Set(agree.map(p => p.ident)).size > (best ? best.idents : 0)) best = { agree, idents: new Set(agree.map(p => p.ident)).size };
  }
  if (!best || best.idents < minAgree) return null;
  // Refit on everything that agreed, then once more on what agrees with that:
  // the consensus of the sheet, not the two labels that happened to seed it.
  let fit = fitSimilarity(best.agree);
  for (let pass = 0; fit && pass < 2; pass++) {
    const gate = spanOf(fit) * 0.01;
    const agree = pairs.filter(p => error(fit, p) <= gate);
    if (new Set(agree.map(p => p.ident)).size < minAgree) break;
    best.agree = agree;
    fit = fitSimilarity(agree);
  }
  if (!fit) return null;
  const metres = best.agree.map(p => error(fit, p) * metresPerUnit(p.lat)).sort((a, b) => a - b);
  return {
    ...fit,
    idents: [...new Set(best.agree.map(p => p.ident))],
    medianM: Math.round(metres[Math.floor(metres.length / 2)]),
  };
}

/* ── Where the aircraft is on a chart, from the fixes the chart prints ──────
   A chart with a map drawn to scale is placed by that map (sheetFit). On the
   others, which are not drawn to scale, the position comes from the
   fixes nearest the aircraft, not from one fit of the whole sheet. Over a
   printed fix (within snapNm) the aircraft sits on that fix's label; between
   fixes it is mapped with the affine transform of the three nearest fixes
   that are not in a line (two give a similarity, one alone is not enough).
   labels: [{ text, x, y }] in sheet units; refs: Map(IDENT -> { lat, lon }).
   -> { x, y, rot, on, via } or null. rot is the chart angle of true north. */
const RAD = Math.PI / 180;
const merc = (lat, lon) => [lon * RAD, Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * RAD / 2))];
function gcNm(lat1, lon1, lat2, lon2) {
  const a = Math.sin((lat2 - lat1) * RAD / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin((lon2 - lon1) * RAD / 2) ** 2;
  return 3440.065 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/* An approach chart prints a fix on its map, in its side view and often in its
   notes, and each name stands beside its symbol, not on it. The map is drawn to
   scale, so the right symbols are the ones that agree on one scale and position.
   FAA approach charts (numbered AL-) use a few fixed scales and other states
   print theirs, so there one symbol is enough when the other names stand where
   that puts them; elsewhere the scale comes from the symbols themselves. */
const FAA_SCALES = [250e3, 500e3, 750e3, 1e6];
const POINT_M = 0.0254 / 72, EARTH_M = 6371000;
const NEAR = 40, BESIDE = 45; // page points
const ident = text => String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function printedScales(labels) {
  for (const { text } of labels) {
    const m = /^1\s*:\s*(\d{2,3})[ .,\u00a0]?000$|^1\s*:\s*1[ .,\u00a0]000[ .,\u00a0]000$/.exec(String(text || '').trim());
    if (m) return [m[1] ? Number(m[1]) * 1000 : 1e6];
  }
  const says = re => labels.some(l => re.test(String(l.text || '').trim()));
  // The FAA's departures and arrivals carry the same number but are not to scale.
  return says(/^AL-\d+ \(FAA\)/) && says(/MISSED APPROACH/) ? FAA_SCALES : [];
}

/** The sheet's own map as a transform { at(lat, lon) -> [x, y] | null, rot, ids }, or null. */
export function sheetFit(labels, symbols, refs) {
  const fixes = new Map(), marks = [];
  const scales = printedScales(labels), faa = scales.length > 1, exact = faa ? 2 : 3.5;
  // An FAA inset says "(not to scale)" along its top: nothing in it can place anything.
  const insets = faa ? labels.filter(l => /^\(not to scale\)$/i.test(String(l.text || '').trim())) : [];
  if (insets.length) symbols = symbols.filter(s => !insets.some(t => Math.abs(s.x - t.x) < 80 && s.y > t.y && s.y - t.y < 200));
  for (const l of labels) {
    // A navaid's box prints its frequency before its name: "110.8 SMO".
    const id = ident(String(l.text || '').replace(/^\d{3}\.\d+\s+/, '')), r = id.length > 2 && !/^\d\d[LCR]$/.test(id) && refs.get(id);
    if (!r || !Number.isFinite(r.lat) || !Number.isFinite(r.lon)) continue;
    if (!fixes.has(id)) { const [u, m] = merc(r.lat, r.lon); fixes.set(id, { id, u, v: -m, lat: r.lat, at: [] }); }
    const f = fixes.get(id);
    f.at.push(l);
    // An FAA navaid's name box can stand anywhere, joined to its symbol by a line.
    const reach = !faa ? NEAR : id.length === 3 ? Infinity : 60;
    for (const s of symbols) if ((faa || !s.tick) && Math.hypot(s.x - l.x, s.y - l.y) <= reach) marks.push({ f, x: s.x, y: s.y });
  }
  const all = [...fixes.values()];
  let best = null;
  const judge = (a, b, p) => {
    const X = f => p.x + a * (f.u - p.f.u) - b * (f.v - p.f.v), Y = f => p.y + b * (f.u - p.f.u) + a * (f.v - p.f.v);
    const hit = new Map();
    for (const o of marks) {
      const e = Math.hypot(X(o.f) - o.x, Y(o.f) - o.y);
      if (e <= exact && !(hit.has(o.f) && hit.get(o.f).e <= e)) hit.set(o.f, { ...o, e });
    }
    const named = all.filter(f => !hit.has(f) && f.at.some(l => Math.hypot(l.x - X(f), l.y - Y(f)) <= BESIDE));
    const on = [...hit.values()], score = on.length + named.length * 0.2, off = on.reduce((s, o) => s + o.e, 0);
    if (best && (score < best.score || (score === best.score && off >= best.off))) return;
    best = { score, off, on, seen: on.length + named.length, a, b, p, spots: [...on, ...named.map(f => ({ x: X(f), y: Y(f) }))] };
  };
  for (const p of marks) for (const k of scales) judge(EARTH_M * Math.cos(p.f.lat * RAD) / (k * POINT_M), 0, p);
  // With the scale printed two symbols settle it. With four scales to choose from, an
  // inset drawn "not to scale" can match three, so nearly every other name must agree too.
  const sure = best && (faa ? best.on.length >= 4 || (best.on.length === 3 && best.seen >= all.length * 0.8)
    : best.on.length >= 2);
  if (!sure) {
    best = null;
    if (scales.length) return null;
    for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++) {
      const p = marks[i], q = marks[j];
      const du = q.f.u - p.f.u, dv = q.f.v - p.f.v, dx = q.x - p.x, dy = q.y - p.y, n = du * du + dv * dv;
      if (!n || Math.hypot(dx, dy) < 25) continue;
      const a = (dx * du + dy * dv) / n, b = (dy * du - dx * dv) / n;
      if (offSquare(Math.atan2(b, a)) <= MAX_TURN) judge(a, b, p);
    }
    if (!best || best.on.length < 5 || best.on.length < all.length * 0.6) return null; // a schematic
  }
  // Settle on everything that agreed, not on the symbol that happened to come first.
  let fit = { a: best.a, b: best.b, tx: best.p.x - best.a * best.p.f.u + best.b * best.p.f.v, ty: best.p.y - best.b * best.p.f.u - best.a * best.p.f.v };
  const settled = best.on.length > 3 && fitSimilarity(best.on.map(o => ({ chart: [o.f.u, o.f.v], world: [o.x, o.y] })));
  if (settled && offSquare(Math.atan2(settled.b, settled.a)) <= MAX_TURN) fit = settled;
  // The map reaches a little past its fixes and its runways: how far depends on the sheet.
  const spots = [...best.spots], edge = scales.length === 1 ? 110 : 25;
  for (const [id, r] of refs) if (isRunway(id)) { const [u, m] = merc(r.lat, r.lon), [x, y] = applyFit(fit, u, -m); spots.push({ x, y }); }
  const xs = spots.map(o => o.x), ys = spots.map(o => o.y);
  const box = [Math.min(...xs) - edge, Math.max(...xs) + edge, Math.min(...ys) - edge, Math.max(...ys) + edge];
  return {
    ids: best.on.map(o => o.f.id), rot: Math.atan2(fit.b, fit.a),
    offM: Math.round(best.off / best.on.length * EARTH_M * Math.cos(best.p.f.lat * RAD) / Math.hypot(fit.a, fit.b)),
    raw(lat, lon) { const [u, m] = merc(lat, lon); return applyFit(fit, u, -m); },
    // Beyond its fixes the sheet has run out of map: nothing to stand on there.
    at(lat, lon) {
      const [u, m] = merc(lat, lon), [x, y] = applyFit(fit, u, -m);
      return x >= box[0] && x <= box[1] && y >= box[2] && y <= box[3] ? [x, y] : null;
    },
  };
}

/** A sheet drawn to scale as a map layer: its canvas (scale pixels to the point) to the
 *  map's world units, in the shape fitChart returns. Null when the sheet has no such map. */
export function sheetOverlay(labels, symbols, refs, project, scale = 1) {
  const sheet = sheetFit(labels.map(l => ({ text: l.text, x: l.x / scale, y: l.y / scale })), symbols || [], refs);
  if (!sheet) return null;
  // Both are Mercator, so two points a degree apart carry the whole transform across.
  const { lat, lon } = refs.get(sheet.ids[0]);
  const pair = (la, lo) => ({ chart: sheet.raw(la, lo).map(v => v * scale), world: project(la, lo) });
  const fit = fitSimilarity([pair(lat, lon), pair(lat, lon + 1)]);
  return fit && { ...fit, idents: sheet.ids, medianM: sheet.offM };
}

const sheets = new WeakMap(); // labels -> { size, fit }: worked out once per page
function sheetOf(labels, symbols, refs) {
  const hit = sheets.get(labels);
  if (hit && hit.size === refs.size && hit.symbols === symbols) return hit.fit;
  const fit = sheetFit(labels, symbols, refs);
  sheets.set(labels, { size: refs.size, symbols, fit });
  return fit;
}

export function placeOnChart(labels, refs, lat, lon, { snapNm = 0.6, maxNm = 60, symbols = [], snapUnits = 36, route = [] } = {}) {
  if (!refs || !Array.isArray(labels) || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const sheet = sheetOf(labels, symbols, refs);
  if (sheet) {
    const at = sheet.at(lat, lon);
    if (at || printedScales(labels).length) return at && { x: at[0], y: at[1], rot: sheet.rot, on: '', via: sheet.ids };
  }
  symbols = symbols.filter(s => !s.tick);
  const byId = new Map(), printed = new Map();
  for (const label of labels) { const id = ident(label.text); printed.set(id, [...(printed.get(id) || []), label]); }
  for (let [id, copies] of printed) {
    // Two-letter tokens (runway sides, units) are too ambiguous to place by.
    if (id.length < 3) continue;
    // A name printed in two places is on the map only where a symbol stands beside it.
    // Still two places: no telling which, so do without it.
    if (copies.length > 1) copies = copies.filter(l => symbols.some(s => Math.hypot(s.x - l.x, s.y - l.y) <= snapUnits));
    const label = copies[0];
    if (!label || copies.some(l => Math.hypot(l.x - label.x, l.y - label.y) > snapUnits)) continue;
    const ref = refs.get(id);
    if (!ref || !Number.isFinite(ref.lat) || !Number.isFinite(ref.lon)) continue;
    byId.set(id, { id, sx: label.x, sy: label.y, lat: ref.lat, lon: ref.lon, w: merc(ref.lat, ref.lon), d: gcNm(lat, lon, ref.lat, ref.lon) });
  }
  // The fix itself is the symbol printed next to its name, not the name: pair each
  // named fix with a nearby symbol, closest pairs first, one symbol per fix.
  const pairs = [];
  for (const f of byId.values()) symbols.forEach((s, i) => { const d = Math.hypot(s.x - f.sx, s.y - f.sy); if (d <= snapUnits) pairs.push([d, f, i]); });
  pairs.sort((a, b) => a[0] - b[0]);
  const takenFix = new Set(), takenSym = new Set();
  for (const [, f, i] of pairs) { if (takenFix.has(f.id) || takenSym.has(i)) continue; takenFix.add(f.id); takenSym.add(i); f.sx = symbols[i].x; f.sy = symbols[i].y; }
  const pts = [...byId.values()].sort((a, b) => a.d - b.d);
  if (!pts.length || pts[0].d > maxNm) return null;
  const [ax0, ay0] = merc(lat, lon);
  // Flying a leg of the route whose two fixes the chart prints: place the aircraft
  // along that printed leg by how far along it is. Charts not drawn to scale still
  // draw each leg as a line between its fixes, so this stays on the line.
  const ids = (Array.isArray(route) ? route : []).map(r => String(r || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
  let leg = null;
  for (let i = 0; i < ids.length - 1; i++) {
    const a = byId.get(ids[i]), b = byId.get(ids[i + 1]);
    if (!a || !b) continue;
    const dx = b.w[0] - a.w[0], dy = b.w[1] - a.w[1], L2 = dx * dx + dy * dy;
    if (!L2) continue;
    const u = ((ax0 - a.w[0]) * dx + (ay0 - a.w[1]) * dy) / L2;
    if (u < -0.05 || u > 1.05) continue;
    const cu = Math.max(0, Math.min(1, u)), xt = gcNm(lat, lon, a.lat + (b.lat - a.lat) * cu, a.lon + (b.lon - a.lon) * cu);
    if (xt <= 8 && (!leg || xt < leg.xt)) leg = { a, b, u: cu, xt };
  }
  if (leg) {
    const { a, b, u } = leg;
    const chartAngle = Math.atan2(b.sx - a.sx, -(b.sy - a.sy));
    const trueAngle = Math.atan2(b.w[0] - a.w[0], b.w[1] - a.w[1]);
    return { x: a.sx + (b.sx - a.sx) * u, y: a.sy + (b.sy - a.sy) * u, rot: chartAngle - trueAngle, on: u < .02 ? a.id : u > .98 ? b.id : '', via: [a.id, b.id], leg: true };
  }
  // A sheet drawn to scale whose fixes did not agree: a guess here would be miles out.
  if (printedScales(labels).length) return null;
  const near = pts.slice(0, 8);
  let T = null, via = [];
  // Affine from the nearest three fixes that span an area.
  for (let i = 0; i < near.length && !T; i++) for (let j = i + 1; j < near.length && !T; j++) for (let k = j + 1; k < near.length && !T; k++) {
    const [p, q, r] = [near[i], near[j], near[k]];
    const det = (q.w[0] - p.w[0]) * (r.w[1] - p.w[1]) - (r.w[0] - p.w[0]) * (q.w[1] - p.w[1]);
    const span = Math.max(Math.hypot(q.w[0] - p.w[0], q.w[1] - p.w[1]), Math.hypot(r.w[0] - p.w[0], r.w[1] - p.w[1])) ** 2;
    if (!(Math.abs(det) > span * 0.08)) continue;
    const solve = (vp, vq, vr) => {
      const a = ((vq - vp) * (r.w[1] - p.w[1]) - (vr - vp) * (q.w[1] - p.w[1])) / det;
      const b = ((vr - vp) * (q.w[0] - p.w[0]) - (vq - vp) * (r.w[0] - p.w[0])) / det;
      return [a, b, vp - a * p.w[0] - b * p.w[1]];
    };
    const X = solve(p.sx, q.sx, r.sx), Y = solve(p.sy, q.sy, r.sy);
    T = (x, y) => [X[0] * x + X[1] * y + X[2], Y[0] * x + Y[1] * y + Y[2]];
    via = [p.id, q.id, r.id];
  }
  if (!T && near.length >= 2) {
    // Two fixes: rotation, scale and shift (the sheet's y runs down, so mirror it).
    const [p, q] = near;
    const dw = [q.w[0] - p.w[0], -(q.w[1] - p.w[1])], ds = [q.sx - p.sx, q.sy - p.sy];
    const n = dw[0] ** 2 + dw[1] ** 2;
    if (n > 0) {
      const c = (ds[0] * dw[0] + ds[1] * dw[1]) / n, s = (ds[1] * dw[0] - ds[0] * dw[1]) / n;
      T = (x, y) => { const u = x - p.w[0], v = -(y - p.w[1]); return [p.sx + c * u - s * v, p.sy + s * u + c * v]; };
      via = [p.id, q.id];
    }
  }
  const [ax, ay] = merc(lat, lon);
  const on = pts[0].d <= snapNm ? pts[0].id : '';
  let pos = on ? [pts[0].sx, pts[0].sy] : T ? T(ax, ay) : null;
  if (!pos || !pos.every(Number.isFinite)) return null;
  let rot = 0;
  if (T) { const a = T(ax, ay), b = T(ax, ay + 0.001); rot = Math.atan2(b[0] - a[0], -(b[1] - a[1])); }
  return { x: pos[0], y: pos[1], rot, on, via: on ? [on] : via };
}

/** Centres of the small, square-ish vector shapes on a pdf.js page (fix and navaid
 *  symbols), in page units at scale 1. A short line across an FAA course, which
 *  marks a fix the same way, comes with tick: true. */
export async function pageSymbols(page, O) {
  const symbols = [];
  const viewport = page.getViewport({ scale: 1 });
  const ops = await page.getOperatorList();
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [], pieces = [];
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    if (fn === O.save) stack.push(ctm);
    else if (fn === O.restore) ctm = stack.pop() || ctm;
    else if (fn === O.transform) ctm = mul(ctm, args);
    else if (fn === O.constructPath && args && args[2] && args[2].length >= 4) {
      const [x0, y0, x1, y1] = args[2];
      const pts = [[x0, y0], [x1, y1], [x0, y1], [x1, y0]].map(([x, y]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]);
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
      if (w <= 26 && h <= 26 && Math.max(w, h) >= 1.5) {
        const [x, y] = viewport.convertToViewportPoint((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2);
        pieces.push({ x, y, w, h });
        // The FAA crosses the course line with a 14.4 pt tick at each fix.
        if (args[0] === O.stroke && args[1] && args[1][0] && args[1][0].length <= 7 && Math.abs(Math.hypot(w, h) - 14.4) < 0.6) symbols.push({ x, y, tick: true });
      }
    }
  });
  // Fix symbols are compact, roughly square marks: a star about 10 pt across, a
  // circled fly-over fix up to about 24 pt. Bigger or stretched shapes are lines,
  // arrows and boxes.
  // A star is often drawn as two halves or four quarters, corner to corner: join them,
  // or each part would stand for the fix a few points away from it.
  const part = new Set(), apart = (d, size) => d > size * 0.45 && d < size * 1.15;
  pieces.forEach((p, i) => {
    if (p.w < 3 || p.h < 3 || p.w > 12 || p.h > 12) return;
    for (let j = i + 1; j < pieces.length; j++) {
      const q = pieces[j];
      const dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y);
      if (Math.abs(p.w - q.w) > 1 || Math.abs(p.h - q.h) > 1 || !apart(dx, p.w) || !apart(dy, p.h) || Math.abs(dx - dy) > 1.2) continue;
      part.add(p).add(q);
      symbols.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
    }
  });
  for (const p of pieces) if (!part.has(p) && p.w >= 6 && p.w <= 24 && p.h >= 6 && p.h <= 24 && p.w / p.h > 0.8 && p.w / p.h < 1.25) symbols.push({ x: p.x, y: p.y });
  return symbols;
}
