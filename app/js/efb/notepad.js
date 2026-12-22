/* EFB · Scratchpad. A page to type on and a page to draw on with a finger, a pen or
 * the mouse, plain or printed with the lines of a clearance or an ATIS, each with its
 * own drawing. All of it stays on this device. Strokes are stored as fractions of the page, so they keep their
 * place when the screen turns or the window changes size.
 */

const TEXT_KEY = 'stratos.efb.notepad.text';
const STROKES_KEY = 'stratos.efb.notepad.strokes';
const MODE_KEY = 'stratos.efb.notepad.mode';
const PAPER_KEY = 'stratos.efb.notepad.paper';

const PAPERS = [
  ['plain', 'Plain', []],
  ['clearance', 'Clearance', ['Cleared to', 'Route', 'Altitude', 'Frequency', 'Squawk']],
  ['atis', 'ATIS', ['Information', 'Runway', 'Wind', 'Visibility and clouds', 'Temperature', 'QNH', 'Remarks']],
];

// `value` is what a stroke is saved with and shows on the dark pad; `day` is the same pen on white paper.
const COLORS = [
  { value: '#f4f7f9', day: '#0b1220', label: 'Ink' },
  { value: '#56d6e6', day: '#0a6a7a', label: 'Teal' },
  { value: '#ffc233', day: '#a05a00', label: 'Amber' },
  { value: '#63e08c', day: '#17703e', label: 'Green' },
];
/* The width saved with an eraser stroke; it rubs out five times as wide, 10, 25 or 50 pixels. */
const ERASERS = [[2, 'Thin'], [5, 'Medium'], [10, 'Thick']];
const onPaper = value => (document.documentElement.dataset.theme === 'day' && COLORS.find(item => item.value === value)?.day) || value;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : raw;
  } catch (_) { return fallback; }
}

function write(key, value) {
  try { localStorage.setItem(key, value); } catch (_) { /* private mode */ }
}

function cleanStrokes(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(stroke => stroke && Array.isArray(stroke.pts))
    .map(stroke => ({
      c: typeof stroke.c === 'string' ? stroke.c : COLORS[0].value,
      w: Number(stroke.w) || 2,
      e: Boolean(stroke.e),
      pts: stroke.pts.filter(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)),
    }))
    .filter(stroke => stroke.pts.length);
}

/** One drawing per paper. Older versions saved a single list: it stays on the paper that is open. */
export function drawingPages(json, openPaper) {
  let saved = null;
  try { saved = JSON.parse(json); } catch (_) { /* damaged: start blank */ }
  if (Array.isArray(saved)) saved = { [openPaper]: saved };
  return Object.fromEntries(PAPERS.map(([id]) => [id, cleanStrokes(saved?.[id])]));
}

export async function mount(root, ctx) {
  let mode = read(MODE_KEY, 'type') === 'draw' ? 'draw' : 'type';
  let paper = PAPERS.find(([id]) => id === read(PAPER_KEY, 'clearance')) || PAPERS[0];
  const pages = drawingPages(read(STROKES_KEY, '{}'), paper[0]);
  let strokes = pages[paper[0]];
  let current = null;
  let color = COLORS[0].value;
  let width = 2;
  let eraser = 0;   // the width being rubbed out with, or 0 while a pen is in use
  let saveTimer = null;

  root.innerHTML = `
    <div class="np">
      <div class="np-bar">
        <div class="e-seg" role="group" aria-label="Type or draw"><button type="button" data-mode="type">Type</button><button type="button" data-mode="draw">Draw</button></div>
        <div class="np-tools" id="np-draw-tools">
          <div class="e-seg" role="group" aria-label="Paper">${PAPERS.map(([id, name]) => `<button type="button" data-paper="${id}">${name}</button>`).join('')}</div>
          <div class="np-pens" role="group" aria-label="Pen colour">${COLORS.map(item => `<button type="button" data-color="${item.value}" aria-label="${item.label}" aria-pressed="${item.value === color}"><i style="background:${onPaper(item.value)}"></i></button>`).join('')}</div>
          <div class="np-pens np-rub" role="group" aria-labelledby="np-rub"><span id="np-rub">Eraser</span>${ERASERS.map(([size, name]) => `<button type="button" data-rub="${size}" aria-label="${name}" title="${name}" aria-pressed="false"><i style="--d:${size * 1.8 + 3}px"></i></button>`).join('')}</div>
          <button class="e-btn" type="button" data-undo>Undo</button>
        </div>
        <span class="e-spacer"></span><button class="e-btn" type="button" data-clear>Clear</button>
      </div>
      <div class="np-page" id="np-type"><textarea id="np-text" spellcheck="true" aria-label="Typed note" placeholder="Frequencies, clearances, gate, anything. It stays on this device."></textarea></div>
      <div class="np-page" id="np-draw"><div class="np-paper" id="np-paper" aria-hidden="true"></div><canvas id="np-canvas" aria-label="Drawn note"></canvas></div>
      <span class="e-small e-muted" id="np-status" aria-live="polite"></span>
    </div>`;

  const textEl = root.querySelector('#np-text');
  const drawHost = root.querySelector('#np-draw');
  const typePane = root.querySelector('#np-type');
  const drawPane = root.querySelector('#np-draw');
  const tools = root.querySelector('#np-draw-tools');
  const statusEl = root.querySelector('#np-status');
  const canvas = root.querySelector('#np-canvas');
  const context = canvas.getContext('2d');

  textEl.value = read(TEXT_KEY, '');

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function saveStrokes() {
    write(STROKES_KEY, JSON.stringify(pages));
    setStatus('Saved');
  }

  /* ── drawing ──────────────────────────────────────────────────────── */

  function sizeCanvas() {
    const rect = drawHost.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint();
  }

  function paintStroke(stroke) {
    if (!stroke.pts.length) return;
    context.save();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = stroke.e ? 'rgba(0,0,0,1)' : onPaper(stroke.c);
    context.globalCompositeOperation = stroke.e ? 'destination-out' : 'source-over';
    context.lineWidth = stroke.e ? Math.max(10, stroke.w * 5) : stroke.w;
    context.beginPath();
    const w = drawHost.clientWidth;
    const h = drawHost.clientHeight;
    stroke.pts.forEach((point, index) => {
      const x = point[0] * w;
      const y = point[1] * h;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.stroke();
    context.restore();
  }

  function paint() {
    const w = drawHost.clientWidth;
    const h = drawHost.clientHeight;
    context.clearRect(0, 0, w, h);
    for (const stroke of strokes) paintStroke(stroke);
    if (current) paintStroke(current);
  }

  function pointFrom(event) {
    const rect = canvas.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width))),
      Math.min(1, Math.max(0, (event.clientY - rect.top) / Math.max(1, rect.height))),
    ];
  }

  // Without this a quick stroke counts as a scroll, and the browser drops the next tap.
  canvas.addEventListener('touchstart', event => event.preventDefault(), { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (mode !== 'draw') return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    current = { c: color, w: eraser || width, e: eraser > 0, pts: [pointFrom(event)] };
    paint();
  });

  canvas.addEventListener('pointermove', event => {
    if (!current) return;
    const point = pointFrom(event);
    const last = current.pts[current.pts.length - 1];
    if (Math.abs(last[0] - point[0]) + Math.abs(last[1] - point[1]) < 0.0015) return;
    current.pts.push(point);
    paint();
  });

  function endStroke() {
    if (!current) return;
    if (current.pts.length < 2) current.pts.push([current.pts[0][0] + 0.0006, current.pts[0][1]]);
    strokes.push(current);
    current = null;
    paint();
    saveStrokes();
  }

  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('pointerleave', event => { if (event.buttons === 0) endStroke(); });

  /* ── modes and controls ───────────────────────────────────────────── */

  function setMode(next) {
    mode = next === 'draw' ? 'draw' : 'type';
    write(MODE_KEY, mode);
    typePane.hidden = mode !== 'type';
    drawPane.hidden = mode !== 'draw';
    tools.hidden = mode !== 'draw';
    root.querySelectorAll('[data-mode]').forEach(button => {
      button.setAttribute('aria-pressed', button.dataset.mode === mode ? 'true' : 'false');
    });
    if (mode === 'draw') {
      sizeCanvas();
      paint();
    } else {
      textEl.focus({ preventScroll: true });
    }
  }

  root.querySelectorAll('[data-mode]').forEach(button => {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  });

  function setPaper(id) {
    endStroke();
    paper = PAPERS.find(item => item[0] === id);
    strokes = pages[id];
    write(PAPER_KEY, id);
    root.querySelector('#np-paper').innerHTML = paper[2].map(label => `<span>${label}</span>`).join('');
    root.querySelectorAll('[data-paper]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.paper === id)));
    paint();
  }
  root.querySelectorAll('[data-paper]').forEach(button => button.addEventListener('click', () => setPaper(button.dataset.paper)));

  root.querySelectorAll('[data-color]').forEach(button => {
    button.addEventListener('click', () => {
      color = button.dataset.color;
      setEraser(0);
    });
  });

  const rubs = root.querySelectorAll('[data-rub]');
  function setEraser(size) {
    eraser = size;
    rubs.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.rub) === size)));
    root.querySelectorAll('[data-color]').forEach(button => button.setAttribute('aria-pressed', String(!size && button.dataset.color === color)));
    // The pointer is a ring as wide as what it rubs out.
    const across = size * 5 + 2;
    const ring = `<svg xmlns="http://www.w3.org/2000/svg" width="${across}" height="${across}"><circle cx="${across / 2}" cy="${across / 2}" r="${across / 2 - 1}" fill="none" stroke="#808890" stroke-width="1.5"/></svg>`;
    canvas.style.cursor = size ? `url("data:image/svg+xml,${encodeURIComponent(ring)}") ${across / 2} ${across / 2}, crosshair` : '';
  }
  // Tapping the size in use goes back to the pen.
  rubs.forEach(button => button.addEventListener('click', () => {
    const size = Number(button.dataset.rub);
    setEraser(size === eraser ? 0 : size);
  }));

  root.querySelector('[data-undo]').addEventListener('click', () => {
    if (!strokes.length) { setStatus('Nothing to undo'); return; }
    strokes.pop();
    paint();
    saveStrokes();
  });

  root.querySelector('[data-clear]').addEventListener('click', () => {
    if (mode === 'draw') {
      if (!strokes.length) return;
      if (!window.confirm(`Clear the drawing on the ${paper[1]} page?`)) return;
      strokes.length = 0;
      paint();
      saveStrokes();
      return;
    }
    if (!textEl.value) return;
    if (!window.confirm('Clear the typed note on this device?')) return;
    textEl.value = '';
    write(TEXT_KEY, '');
    setStatus('Cleared');
  });

  textEl.addEventListener('input', () => {
    setStatus('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      write(TEXT_KEY, textEl.value);
      setStatus('Saved');
    }, 350);
  });

  const observer = new ResizeObserver(() => {
    if (mode !== 'draw') return;
    sizeCanvas();
    paint();
  });
  observer.observe(drawHost);
  const onTheme = () => {
    root.querySelectorAll('[data-color] i').forEach(dot => { dot.style.background = onPaper(dot.parentElement.dataset.color); });
    paint();
  };
  window.addEventListener('stratos:efb-theme', onTheme);

  setPaper(paper[0]);
  setMode(mode);
  setStatus('');

  return {
    destroy() {
      clearTimeout(saveTimer);
      observer.disconnect();
      window.removeEventListener('stratos:efb-theme', onTheme);
      if (mode === 'type') write(TEXT_KEY, textEl.value);
    },
  };
}
