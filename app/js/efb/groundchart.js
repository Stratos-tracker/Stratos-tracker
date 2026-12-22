/* EFB · Airport ground chart.
 *
 * Draws the OpenStreetMap aeroway ways the bridge caches for one airfield as a
 * chart: aprons and terminals as surfaces, taxiways with edge and centreline,
 * runways with centreline and threshold bars, and refs only where the way
 * carries one. The taxi route is a shortest path over those centre lines from
 * the live aircraft position to the runway threshold the plan names; when the
 * charted ways do not join them the card says so instead of drawing a route.
 */

import {
  airportOrigin, bearingDegrees, geometryBounds, holdingPoints, localise,
  normaliseWays, overpassQuery, routeHolds, runwayTarget, taxiRoute, waysFromOverpass,
  LINE_TYPES, OVERPASS_MIRRORS,
} from '../lib/groundchart.js';
import { defaultBridgeBase, isHostedPage } from '../bridge.js';
import { aerowaysFromTiles } from '../lib/aerotiles.js';
import { glyph } from './icons.js';

const esc = value => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** "Taxiway B" and "twy b" are both taxiway B. */
const cleanRef = ref => String(ref || '').replace(/^(taxiway|twy)\s+/i, '').trim();

/** The hold-short warning for the next holding point on the route, once it is within `withinM` metres. */
export function holdAlert(holds, withinM = 200) {
  const next = (holds || [])[0];
  if (!next || !(next.alongM <= withinM)) return '';
  const name = next.ref ? `HOLD SHORT ${String(next.ref).toUpperCase()}` : 'HOLD SHORT';
  return `${name} in ${Math.max(0, Math.round(next.alongM / 10) * 10)} m`;
}

/** The distinct taxiway names on the chart, in natural order (A, A1, A2, B, …). */
export function taxiwayNames(local) {
  const names = new Set();
  for (const way of local) if (LINE_TYPES.has(way.type) && way.type !== 'runway' && cleanRef(way.ref)) names.add(cleanRef(way.ref).toUpperCase());
  return [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/** Direction (radians, local east/north) of the charted taxiway nearest a point, or null beyond 40 m. */
function taxiAngleAt(localWays, at) {
  let best = null;
  for (const way of localWays) {
    if (!LINE_TYPES.has(way.type)) continue;
    for (let i = 1; i < way.points.length; i += 1) {
      const a = way.points[i - 1];
      const b = way.points[i];
      const d = distanceToSegment(at.x, at.y, a.x, a.y, b.x, b.y);
      if (d <= 40 && (!best || d < best.d)) best = { d, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
  }
  return best ? best.angle : null;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? clamp(((px - ax) * dx + (py - ay) * dy) / length, 0, 1) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

/**
 * Ask the Overpass mirrors with staggered (hedged) requests: start one, and if
 * it has not answered within staggerMs start the next as well, keeping the
 * earlier ones running; a failure starts the next at once. The first good
 * answer wins and the rest are cancelled. Some mirrors hang without answering,
 * so trying them strictly one after another can take minutes.
 */
export function hedgedOverpass(query, { mirrors = OVERPASS_MIRRORS, staggerMs = 8000, timeoutMs = 45000, fetcher = fetch } = {}) {
  const controllers = [];
  let lastError = 'no server answered';
  return new Promise(resolve => {
    let next = 0;
    let pending = 0;
    let done = false;
    let stagger = 0;
    const finish = ways => {
      if (done) return;
      done = true;
      clearTimeout(stagger);
      controllers.forEach(controller => controller.abort());
      resolve({ ways, lastError });
    };
    const launch = () => {
      if (done || next >= mirrors.length) return;
      const url = mirrors[next++];
      const host = new URL(url).hostname;
      const controller = new AbortController();
      controllers.push(controller);
      pending += 1;
      const kill = setTimeout(() => controller.abort(), timeoutMs);
      fetcher(`${url}?data=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then(response => {
          if (!response.ok) throw new Error(`${host} answered ${response.status}`);
          return response.json();
        })
        .then(payload => {
          // A timed-out query still answers 200, with a remark and no elements.
          if (payload.remark && !(payload.elements || []).length) throw new Error(`${host}: ${payload.remark}`);
          finish(waysFromOverpass(payload));
        })
        .catch(error => {
          if (done) return;
          lastError = error.name === 'AbortError' ? `${host} timed out` : (error.message || `${host} unreachable`);
          launch();
        })
        .finally(() => {
          clearTimeout(kill);
          pending -= 1;
          if (!done && pending === 0 && next >= mirrors.length) finish(null);
        });
      clearTimeout(stagger);
      stagger = setTimeout(launch, staggerMs);
    };
    launch();
  });
}

export class GroundChart {
  constructor(container, { airport, runway = '', accent = '#ee86e6', ways = null } = {}) {
    this.container = container;
    this.airport = airport;
    this.runway = String(runway || '');
    this.accent = accent;
    this.ways = [];
    this.local = [];
    this.origin = null;
    this.bounds = null;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.position = null;
    this.route = null;
    this.routeTarget = null;
    this.holds = [];
    this.routeHoldList = [];
    this.baseStatus = '';
    this.selected = null;
    this.hover = null;
    this.drag = null;
    this.frame = 0;
    this.destroyed = false;
    this.status = 'Loading the charted geometry…';
    // A caller may hand over already-fetched ways (preview and tests); the
    // page itself always lets the bridge be the source.
    this.injected = Array.isArray(ways) ? ways : null;

    container.innerHTML = `
      <div class="gc-head">
        <div class="gc-title"><b>Airport map</b><span class="gc-status" data-gc-status>Loading the charted geometry…</span></div>
        <div class="gc-holdalert" data-gc-holdalert role="alert" hidden></div>
        <div class="gc-tools">
          <label class="gc-find">${glyph('search', 16)}<input data-gc-find list="gc-twys-${esc(airport.id)}" placeholder="Find taxiway" aria-label="Find a taxiway by name" autocomplete="off" spellcheck="false"></label>
          <datalist id="gc-twys-${esc(airport.id)}" data-gc-list></datalist>
          <button type="button" data-gc="in" title="Zoom in" aria-label="Zoom in">+</button>
          <button type="button" data-gc="out" title="Zoom out" aria-label="Zoom out">−</button>
          <button type="button" data-gc="fit" title="Fit the airfield" aria-label="Fit the airfield">Fit</button>
        </div>
      </div>
      <div class="gc-wrap">
        <canvas aria-label="Airport ground chart for ${esc(airport.id)}"></canvas>
        <div class="gc-tip" hidden></div>
        <div class="gc-empty" hidden></div>
      </div>
      <div class="gc-legend">
        <span><i class="gc-key runway"></i>Runway</span>
        <span><i class="gc-key taxi"></i>Taxiway</span>
        <span><i class="gc-key apron"></i>Apron</span>
        <span><i class="gc-key terminal"></i>Terminal</span>
        <span><i class="gc-key route"></i>Taxi route</span>
        <span><i class="gc-key hold"></i>Holding point</span>
      </div>
      <div class="gc-note">© OpenStreetMap contributors (ODbL)</div>`;

    this.canvas = container.querySelector('canvas');
    this.tip = container.querySelector('.gc-tip');
    this.empty = container.querySelector('.gc-empty');
    this.statusEl = container.querySelector('[data-gc-status]');
    this.holdAlertEl = container.querySelector('[data-gc-holdalert]');
    this.findEl = container.querySelector('[data-gc-find]');
    this.found = new Set();
    this.findEl.addEventListener('input', () => { if (!this.findEl.value.trim()) this.findTaxiway(''); });
    this.findEl.addEventListener('change', () => this.findTaxiway(this.findEl.value));
    this.findEl.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); this.findTaxiway(this.findEl.value); } });

    this.onWheel = event => {
      event.preventDefault();
      this.zoomAt(event.clientX, event.clientY, event.deltaY > 0 ? 0.88 : 1.14);
    };
    this.onDown = event => {
      if (event.button != null && event.button !== 0) return;
      this.canvas.setPointerCapture?.(event.pointerId);
      this.drag = { x: event.clientX, y: event.clientY, moved: 0 };
    };
    this.onMove = event => {
      if (this.drag) {
        const dx = event.clientX - this.drag.x;
        const dy = event.clientY - this.drag.y;
        this.drag.moved += Math.abs(dx) + Math.abs(dy);
        this.drag.x = event.clientX;
        this.drag.y = event.clientY;
        this.panX += dx;
        this.panY += dy;
        this.hideTip();
        this.requestDraw();
        return;
      }
      this.hover = this.pickWay(event);
      if (this.hover) this.showWayTip(this.hover, event); else this.hideTip();
      this.requestDraw();
    };
    this.onUp = event => {
      const moved = this.drag && this.drag.moved > 4;
      this.drag = null;
      if (moved) return;
      const way = this.pickWay(event);
      this.selected = way && this.selected === way ? null : way;
      this.requestDraw();
    };
    this.onLeave = () => {
      this.hover = null;
      this.hideTip();
      this.requestDraw();
    };

    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('pointercancel', this.onUp);
    this.canvas.addEventListener('pointerleave', this.onLeave);
    container.querySelectorAll('[data-gc]').forEach(button => {
      button.addEventListener('click', () => {
        const action = button.dataset.gc;
        if (action === 'in') this.zoomAt(null, null, 1.25);
        else if (action === 'out') this.zoomAt(null, null, 0.8);
        else this.fit();
      });
    });

    if (typeof ResizeObserver === 'function') {
      this.watch = new ResizeObserver(() => {
        const width = this.canvas.clientWidth;
        // A width change (tablet rotation, panel resize) needs a fresh fit so
        // the chart stays sharp and fully visible instead of keeping the old
        // scale and clipping at the new edge.
        if (width && Math.abs(width - (this.lastWidth || 0)) > 2) {
          this.lastWidth = width;
          this.fit();
        } else {
          this.requestDraw();
        }
      });
      this.watch.observe(this.canvas);
    }

    this.load();
  }

  showHoldAlert(text) {
    if (!this.holdAlertEl) return;
    this.holdAlertEl.hidden = !text;
    if (this.holdAlertEl.textContent !== (text || '')) this.holdAlertEl.textContent = text || '';
  }

  setStatus(text) {
    this.status = text;
    if (this.statusEl) this.statusEl.textContent = text;
  }

  async load() {
    if (this.injected) { this.useWays(this.injected); return; }
    const { id, lat, lon } = this.airport || {};
    if (!id || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) {
      this.setStatus('This airport has no position, so no ground chart can be placed.');
      this.showEmpty('No airport position');
      return;
    }
    this.setStatus('Loading the charted geometry…');
    // The bridge has the richest data (holding points, terminals) but a cold
    // airfield makes it ask Overpass, which can take minutes. The map tiles
    // answer in a second, so: the bridge if it is quick, else the tiles now and
    // the bridge's version swapped in whenever it arrives.
    const bridge = isHostedPage() ? Promise.resolve(null) : fetch(
      `${defaultBridgeBase().replace(/\/+$/, '')}/osm?id=${encodeURIComponent(id)}&lat=${Number(lat)}&lon=${Number(lon)}`,
      { credentials: location.protocol === 'file:' ? 'omit' : 'include', cache: 'no-store' },
    ).then(r => (r.ok ? r.json() : null)).then(w => (Array.isArray(w) && w.length ? w : null)).catch(() => null);
    const quick = await Promise.race([bridge, new Promise(r => setTimeout(r, 4000))]);
    if (this.destroyed) return;
    if (quick) { this.useWays(quick); return; }
    const tiles = await aerowaysFromTiles(Number(lat), Number(lon)).catch(() => null);
    if (this.destroyed) return;
    if (tiles) {
      this.useWays(tiles, 'more still loading');
      bridge.then(ways => { if (ways && !this.destroyed) this.useWays(ways, '', true); });
      return;
    }
    const late = await bridge;
    if (this.destroyed) return;
    if (late) { this.useWays(late); return; }
    this.setStatus('Bridge offline: reading OpenStreetMap directly…');
    const { ways, lastError } = await hedgedOverpass(overpassQuery(lat, lon));
    if (this.destroyed) return;
    if (ways) { this.useWays(ways); return; }
    this.setStatus(`Ground geometry unavailable: the bridge is offline and OpenStreetMap did not answer (${lastError}).`);
    this.showEmpty('Ground geometry unavailable');
  }

  useWays(raw, source = '', keepView = false) {
    const ways = normaliseWays(raw);
    if (!ways.length) {
      this.ways = [];
      this.setStatus('The bridge returned no charted ground geometry for this airfield.');
      this.showEmpty('No charted geometry');
      return;
    }
    this.ways = ways;
    // One local frame for everything: the geometry's own centre. The aircraft
    // position is converted through the same frame below.
    this.origin = airportOrigin(ways);
    this.local = localise(ways, this.origin);
    this.bounds = geometryBounds(this.local);
    this.holds = holdingPoints(raw).map(hold => {
      const at = this.localFromLatLon(hold);
      return { ...hold, ...at, angle: taxiAngleAt(this.local, at) };
    });
    this.container.classList.remove('is-empty');
    this.empty.hidden = true;
    this.baseStatus = `${taxiwayNames(this.local).length} named taxiways, ${this.holds.length} holding points${source ? ` (${source})` : ''}`;
    this.setStatus(this.baseStatus);
    const list = this.container.querySelector('[data-gc-list]');
    if (list) list.innerHTML = taxiwayNames(this.local).map(name => `<option value="${esc(name)}"></option>`).join('');
    if (!keepView) this.fit();
    this.updateRoute();
    // A search made before the richer data arrived stays applied to it.
    const query = this.findEl ? this.findEl.value : '';
    if (query.trim()) this.findTaxiway(query, keepView);
  }

  /** Highlight every charted way of one taxiway and zoom to it; an empty name clears it. */
  findTaxiway(name, keepView = false) {
    const want = cleanRef(name).toUpperCase();
    this.found = new Set(want ? this.local.filter(way => way.type !== 'runway' && LINE_TYPES.has(way.type) && cleanRef(way.ref).toUpperCase() === want) : []);
    if (!want) { this.setStatus(this.baseStatus); this.requestDraw(); return; }
    if (!this.found.size) {
      this.setStatus(`No taxiway ${want} charted at ${this.airport.id}`);
      this.requestDraw();
      return;
    }
    this.setStatus(`Taxiway ${want} is shown in green`);
    if (!keepView) {
      const b = geometryBounds([...this.found]);
      const all = this.bounds;
      this.zoom = clamp(Math.min(all.width / Math.max(b.width, 60), all.height / Math.max(b.height, 60)) * 0.75, 1, 9);
      const { scale, cx, cy } = this.transform();
      this.panX = -((b.minX + b.maxX) / 2 - cx) * scale;
      this.panY = ((b.minY + b.maxY) / 2 - cy) * scale;
    }
    this.requestDraw();
  }

  showEmpty(text) {
    if (!this.empty) return;
    // The card collapses to a short notice when no geometry is available, so a
    // missing bridge does not leave 420 px of empty chart on the page.
    this.container.classList.add('is-empty');
    this.empty.hidden = false;
    this.empty.textContent = text;
  }

  fit() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.requestDraw();
  }

  zoomAt(clientX, clientY, factor) {
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const x = clientX == null ? rect.width / 2 : clientX - rect.left;
    const y = clientY == null ? rect.height / 2 : clientY - rect.top;
    const before = this.unproject(x, y);
    this.zoom = clamp(this.zoom * factor, 0.6, 9);
    const after = this.unproject(x, y);
    if (before && after) {
      this.panX += (after.x - before.x) * this.scale;
      this.panY -= (after.y - before.y) * this.scale;
    }
    this.requestDraw();
  }

  transform() {
    const canvas = this.canvas;
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    const bounds = this.bounds || { width: 1000, height: 1000, minX: 0, maxX: 0, minY: 0, maxY: 0 };
    const pad = 26;
    const scale = Math.min((width - pad * 2) / bounds.width, (height - pad * 2) / bounds.height) * this.zoom;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    return { width, height, scale, cx, cy };
  }

  project(point) {
    const { width, height, scale, cx, cy } = this.transform();
    return { x: width / 2 + (point.x - cx) * scale + this.panX, y: height / 2 - (point.y - cy) * scale + this.panY };
  }

  unproject(x, y) {
    const { width, height, scale, cx, cy } = this.transform();
    if (!this.scale) this.scale = scale;
    return { x: (x - width / 2 - this.panX) / scale + cx, y: -(y - height / 2 - this.panY) / scale + cy };
  }

  requestDraw() {
    if (this.destroyed || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  updateRoute() {
    if (!this.position) {
      this.route = null;
      this.routeTarget = null;
      return;
    }
    const target = runwayTarget(this.ways, this.position, this.runway);
    if (!target) {
      this.route = null;
      this.routeTarget = null;
      return;
    }
    this.routeTarget = target;
    this.route = taxiRoute(this.ways, this.position, { lat: target.lat, lon: target.lon }, { preferRunway: true });
    this.routeHoldList = this.route ? routeHolds(this.holds, this.route.path) : [];
    const refs = this.routeHoldList.map(hold => hold.ref).filter(Boolean);
    const unnamed = this.routeHoldList.length - refs.length;
    if (unnamed) refs.push(`${unnamed} unnamed`);
    if (this.baseStatus) this.setStatus(refs.length ? `Hold short of ${refs.join(', ')}` : this.baseStatus);
    this.showHoldAlert(holdAlert(this.routeHoldList));
    this.requestDraw();
  }

  setPosition(position) {
    if (!position || !Number.isFinite(Number(position.lat)) || !Number.isFinite(Number(position.lon))) return;
    this.position = { lat: Number(position.lat), lon: Number(position.lon), hdg: Number(position.hdg) };
    this.updateRoute();
    this.requestDraw();
  }

  setRunway(designator) {
    const next = String(designator || '');
    if (next === this.runway) return;
    this.runway = next;
    this.updateRoute();
    this.requestDraw();
  }

  pickWay(event) {
    if (!this.local.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    let best = null;
    let bestDistance = 9;
    for (const way of this.local) {
      if (!['runway', 'taxiway', 'taxilane'].includes(way.type)) continue;
      for (let i = 1; i < way.points.length; i += 1) {
        const a = this.project(way.points[i - 1]);
        const b = this.project(way.points[i]);
        const distance = distanceToSegment(px, py, a.x, a.y, b.x, b.y);
        if (distance < bestDistance) { bestDistance = distance; best = way; }
      }
    }
    return best;
  }

  showWayTip(way, event) {
    if (!this.tip) return;
    const label = way.ref || (way.type === 'runway' ? 'Runway' : 'Taxiway');
    this.tip.hidden = false;
    this.tip.innerHTML = `<b>${esc(label)}</b><span>${esc(way.type)}${way.ref ? '' : ', no name charted'}</span>`;
    const rect = this.canvas.getBoundingClientRect();
    this.tip.style.left = `${clamp(event.clientX - rect.left + 14, 8, Math.max(8, rect.width - 150))}px`;
    this.tip.style.top = `${clamp(event.clientY - rect.top - 10, 8, Math.max(8, rect.height - 60))}px`;
  }

  hideTip() {
    if (this.tip) this.tip.hidden = true;
  }

  draw() {
    if (this.destroyed || !this.ways.length) return;
    const canvas = this.canvas;
    const width = canvas.clientWidth || 0;
    const height = canvas.clientHeight || 0;
    if (!width || !height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#05080b';
    ctx.fillRect(0, 0, width, height);
    this.scale = this.transform().scale;
    // Pavement is drawn at its real width once zoomed in, and never thinner than reads.
    const taxiWidth = Math.max(5, 23 * this.scale);
    const runwayWidth = Math.max(9, 50 * this.scale);

    const byType = { apron: [], terminal: [], taxiway: [], taxilane: [], runway: [] };
    for (const way of this.local) if (byType[way.type]) byType[way.type].push(way);

    const pathFor = way => {
      ctx.beginPath();
      way.points.forEach((point, index) => {
        const p = this.project(point);
        index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
      });
    };

    // Surfaces first: aprons and terminals sit under the movement lines.
    for (const way of byType.apron) {
      pathFor(way);
      ctx.closePath();
      ctx.fillStyle = '#1b2329';
      ctx.fill();
      ctx.strokeStyle = '#34414b';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    for (const way of byType.terminal) {
      pathFor(way);
      ctx.closePath();
      ctx.fillStyle = '#465864';
      ctx.fill();
      ctx.strokeStyle = '#7f95a3';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    const taxiStyle = (way, selected) => {
      pathFor(way);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Pavement as a quiet dark band, the centreline as a solid yellow line,
      // as painted on the airfield; taxilanes are the same line, fainter.
      ctx.strokeStyle = selected ? '#4c3450' : '#3a444c';
      ctx.lineWidth = way.type === 'taxilane' ? taxiWidth * 0.8 : taxiWidth;
      ctx.stroke();
      pathFor(way);
      ctx.strokeStyle = selected ? this.accent : way.type === 'taxilane' ? '#a07b24' : '#ffc233';
      ctx.lineWidth = selected ? 2.4 : way.type === 'taxilane' ? 1.2 : 1.6;
      ctx.stroke();
    };

    for (const way of [...byType.taxilane, ...byType.taxiway]) {
      if (!this.found.has(way)) taxiStyle(way, way === this.selected);
    }
    // A searched taxiway is drawn last, wide and green, so it reads at any zoom.
    for (const way of this.found) {
      pathFor(way);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#1f4f31';
      ctx.lineWidth = taxiWidth + 5;
      ctx.stroke();
      pathFor(way);
      ctx.strokeStyle = '#63e08c';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Runways: casing, asphalt, centreline, threshold bars.
    for (const way of byType.runway) {
      pathFor(way);
      ctx.strokeStyle = '#f4f7f9';
      ctx.lineWidth = runwayWidth + 3;
      ctx.lineCap = 'butt';
      ctx.stroke();
      pathFor(way);
      ctx.strokeStyle = '#59656e';
      ctx.lineWidth = runwayWidth;
      ctx.stroke();
      pathFor(way);
      ctx.strokeStyle = '#f4f7f9';
      ctx.lineWidth = Math.max(1.4, runwayWidth * 0.05);
      ctx.setLineDash([Math.max(10, 36 * this.scale), Math.max(8, 24 * this.scale)]);
      ctx.stroke();
      ctx.setLineDash([]);
      const ends = [way.points[0], way.points[way.points.length - 1]];
      const other = [way.points[way.points.length - 1], way.points[0]];
      ends.forEach((end, index) => {
        const a = this.project(end);
        const b = this.project(other[index]);
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        const normal = angle + Math.PI / 2;
        // The threshold's piano keys: eight stripes across the pavement.
        const stripe = Math.max(5, 30 * this.scale);
        ctx.strokeStyle = '#f4f7f9';
        ctx.lineWidth = Math.max(0.8, runwayWidth * 0.06);
        for (let bar = -3.5; bar <= 3.5; bar += 1) {
          const offset = bar * runwayWidth * 0.115;
          const x = a.x + Math.cos(normal) * offset;
          const y = a.y + Math.sin(normal) * offset;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(angle) * 2, y + Math.sin(angle) * 2);
          ctx.lineTo(x + Math.cos(angle) * (2 + stripe), y + Math.sin(angle) * (2 + stripe));
          ctx.stroke();
        }
      });
    }

    // Holding points: the hold-short marking (solid bar on the taxiway side,
    // dashed on the runway side, which OSM does not say, so both are drawn as
    // a pair) across the nearest charted taxiway. Holds on the route are drawn bolder.
    const onRoute = new Set(this.routeHoldList.map(hold => `${hold.lat},${hold.lon}`));
    for (const hold of this.holds) {
      const p = this.project(hold);
      if (p.x < -20 || p.x > width + 20 || p.y < -20 || p.y > height + 20) continue;
      const hot = onRoute.has(`${hold.lat},${hold.lon}`);
      // Red, so the bars stand out across the yellow centreline.
      ctx.strokeStyle = hot ? '#ff4a3d' : '#ff7a70';
      ctx.lineWidth = hot ? 2.4 : 1.6;
      if (hold.angle == null) {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 4); ctx.lineTo(p.x + 4, p.y); ctx.lineTo(p.x, p.y + 4); ctx.lineTo(p.x - 4, p.y); ctx.closePath();
        ctx.stroke();
        continue;
      }
      const along = -hold.angle; // local y is north-up, the canvas is y-down
      const ax = Math.cos(along), ay = Math.sin(along);
      const half = Math.max(hot ? 8 : 6.5, taxiWidth / 2);
      [-1.8, 1.8].forEach((offset, index) => {
        ctx.setLineDash(index ? [2, 2] : []);
        ctx.beginPath();
        ctx.moveTo(p.x + ax * offset - ay * half, p.y + ay * offset + ax * half);
        ctx.lineTo(p.x + ax * offset + ay * half, p.y + ay * offset - ax * half);
        ctx.stroke();
      });
      ctx.setLineDash([]);
    }

    if (this.route && this.route.path.length > 1) {
      ctx.beginPath();
      this.route.path.forEach((point, index) => {
        const p = this.project(point);
        index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
      });
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#5a2f57';
      ctx.lineWidth = Math.max(8, taxiWidth * 0.5);
      ctx.stroke();
      ctx.strokeStyle = this.accent;
      ctx.lineWidth = Math.max(3, taxiWidth * 0.18);
      ctx.stroke();
    }

    // Labels: only refs the ways carry, placed once each, and never overlapping.
    const placed = [];
    const labels = [];
    const routeRefs = new Set(this.route ? this.route.refs : []);
    for (const way of [...byType.taxiway, ...byType.taxilane]) {
      if (!way.ref) continue;
      let best = null;
      for (let i = 1; i < way.points.length; i += 1) {
        const a = this.project(way.points[i - 1]);
        const b = this.project(way.points[i]);
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (!best || length > best.length) best = { length, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
      if (best && best.length >= 18) labels.push({ text: way.ref, x: best.x, y: best.y, route: routeRefs.has(way.ref) || this.found.has(way), type: 'taxi' });
    }
    // A runway is often charted in pieces: it is named once, at its two far ends.
    const runwayPoints = new Map();
    for (const way of byType.runway) if (way.ref) runwayPoints.set(way.ref, [...(runwayPoints.get(way.ref) || []), ...way.points]);
    for (const [ref, points] of runwayPoints) {
      const parts = ref.split('/');
      const far = from => points.reduce((best, point) => (Math.hypot(point.x - from.x, point.y - from.y) > Math.hypot(best.x - from.x, best.y - from.y) ? point : best));
      const ends = [far(points[0])];
      ends.push(far(ends[0]));
      const toward = [ends[1], ends[0]];
      ends.forEach((end, index) => {
        const p = this.project(end);
        const q = this.project(toward[index]);
        const angle = Math.atan2(q.y - p.y, q.x - p.x) + Math.PI / 2;
        const bearing = bearingDegrees(end, toward[index]);
        const number = Math.round(bearing / 10) % 36;
        const match = parts.find(part => Number(String(part).replace(/\D/g, '')) === (number === 0 ? 36 : number));
        labels.push({ text: match || parts[index] || ref, x: p.x - Math.cos(angle - Math.PI / 2) * 16, y: p.y - Math.sin(angle - Math.PI / 2) * 16, route: false, type: 'runway' });
      });
    }

    for (const hold of this.holds) {
      if (!hold.ref) continue;
      const p = this.project(hold);
      labels.push({ text: hold.ref, x: p.x + 14, y: p.y - 12, route: onRoute.has(`${hold.lat},${hold.lon}`), type: 'hold' });
    }

    labels.sort((a, b) => Number(b.route) - Number(a.route));
    ctx.font = '640 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of labels) {
      const text = String(label.text);
      const w = ctx.measureText(text).width + 10;
      const h = 17;
      const rect = { x: label.x - w / 2, y: label.y - h / 2, w, h };
      if (rect.x < 4 || rect.y < 4 || rect.x + rect.w > width - 4 || rect.y + rect.h > height - 4) continue;
      if (placed.some(other => rect.x < other.x + other.w + 4 && rect.x + rect.w + 4 > other.x && rect.y < other.y + other.h + 3 && rect.y + rect.h + 3 > other.y)) continue;
      placed.push(rect);
      // Coloured as the signs on the airfield: runways white on red, taxiways
      // yellow on black, and black on yellow for the ones on your route.
      const red = label.type === 'runway' || label.type === 'hold';
      ctx.fillStyle = red ? '#b3261e' : label.route ? '#ffc233' : '#05080b';
      ctx.strokeStyle = red ? '#fff' : '#ffc233';
      ctx.lineWidth = 1;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);
      ctx.fillStyle = red ? '#fff' : label.route ? '#05080b' : '#ffc233';
      ctx.fillText(text, label.x, label.y + 0.5);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // The live aircraft, drawn last so it is never hidden by a surface.
    if (this.position) {
        const p = this.project(this.localFromLatLon(this.position));
      if (p.x > -30 && p.x < width + 30 && p.y > -30 && p.y < height + 30) {
        ctx.save();
        ctx.translate(p.x, p.y);
        if (Number.isFinite(this.position.hdg)) ctx.rotate((this.position.hdg * Math.PI) / 180);
        ctx.beginPath();
        ctx.arc(0, 0, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#05080b';
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(5.4, 7);
        ctx.lineTo(0, 4.2);
        ctx.lineTo(-5.4, 7);
        ctx.closePath();
        ctx.fillStyle = '#56d6e6';
        ctx.fill();
        ctx.strokeStyle = '#05080b';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    if (this.routeTarget) {
      const target = this.project(this.localFromLatLon(this.routeTarget));
      ctx.strokeStyle = this.accent;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(target.x, target.y, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  localFromLatLon(point) {
    if (!this.origin) return { x: 0, y: 0 };
    return {
      x: (point.lon - this.origin.lon) * 111320 * Math.cos((this.origin.lat * Math.PI) / 180),
      y: (point.lat - this.origin.lat) * 110540,
    };
  }

  destroy() {
    this.destroyed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    if (this.watch) this.watch.disconnect();
    const canvas = this.canvas;
    canvas.removeEventListener('wheel', this.onWheel);
    canvas.removeEventListener('pointerdown', this.onDown);
    canvas.removeEventListener('pointermove', this.onMove);
    canvas.removeEventListener('pointerup', this.onUp);
    canvas.removeEventListener('pointercancel', this.onUp);
    canvas.removeEventListener('pointerleave', this.onLeave);
    this.hideTip();
  }
}
