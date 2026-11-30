/* App Store · Chrono. Stopwatch with laps, countdowns, UTC and local time.
 * The stopwatch keeps running while you use other apps (its start time is stored). */

const KEY = 'stratos.store.chrono';

function load() {
  try { return { start: null, acc: 0, laps: [], ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) { return { start: null, acc: 0, laps: [] }; }
}
function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* */ } }
export function clock(ms) {
  const t = Math.max(0, Math.floor(ms / 100));
  const h = Math.floor(t / 36000), m = Math.floor(t / 600) % 60, s = Math.floor(t / 10) % 60, d = t % 10;
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

export async function mount(root) {
  let sw = load();
  let cd = { total: 60000, end: null, left: 60000 };
  root.innerHTML = `<div class="sa sa-chrono">
    <div class="sa-clocks"><div class="e-card"><span class="e-label">UTC</span><b id="utc">--:--:--</b></div><div class="e-card"><span class="e-label">Local</span><b id="lcl">--:--:--</b></div></div>
    <div class="e-card sa-watch">
      <span class="e-label">Stopwatch</span><b id="sw">0:00.0</b>
      <div class="sa-btns"><button type="button" class="sa-round" data-sw="lap">Lap</button><button type="button" class="sa-round go" data-sw="go">Start</button><button type="button" class="sa-round" data-sw="reset">Reset</button></div>
      <ol id="laps" class="sa-laps"></ol>
    </div>
    <div class="e-card sa-watch">
      <span class="e-label">Countdown</span><b id="cd">1:00.0</b>
      <div class="sa-presets">${[60, 90, 120, 180, 300].map(s => `<button type="button" data-cd="${s}">${s < 120 ? `${s / 60} min`.replace('1.5 min', '1:30') : `${s / 60} min`}</button>`).join('')}</div>
      <div class="sa-btns"><button type="button" class="sa-round go" data-cdgo>Start</button><button type="button" class="sa-round" data-cdreset>Reset</button></div>
    </div>
  </div>`;
  const $ = id => root.querySelector(id);
  const elapsed = () => sw.acc + (sw.start ? Date.now() - sw.start : 0);
  function drawLaps() {
    $('#laps').innerHTML = sw.laps.map((ms, i) => `<li><span>Lap ${sw.laps.length - i}</span><b>${clock(ms - (sw.laps[i + 1] || 0))}</b><i>${clock(ms)}</i></li>`).join('');
    const go = root.querySelector('[data-sw="go"]');
    go.textContent = sw.start ? 'Stop' : 'Start'; go.classList.toggle('stop', Boolean(sw.start));
  }
  root.addEventListener('click', event => {
    const b = event.target.closest('button');
    if (!b) return;
    if (b.dataset.sw === 'go') { if (sw.start) { sw.acc = elapsed(); sw.start = null; } else sw.start = Date.now(); }
    else if (b.dataset.sw === 'lap') { if (sw.start) sw.laps.unshift(elapsed()); }
    else if (b.dataset.sw === 'reset') sw = { start: null, acc: 0, laps: [] };
    else if (b.dataset.cd) { cd = { total: Number(b.dataset.cd) * 1000, end: null, left: Number(b.dataset.cd) * 1000 }; }
    else if ('cdgo' in b.dataset) { if (cd.end) { cd.left = cd.end - Date.now(); cd.end = null; } else cd.end = Date.now() + cd.left; }
    else if ('cdreset' in b.dataset) cd = { ...cd, end: null, left: cd.total };
    save(sw); drawLaps();
    const g = root.querySelector('[data-cdgo]'); g.textContent = cd.end ? 'Pause' : 'Start'; g.classList.toggle('stop', Boolean(cd.end));
  });
  const tick = () => {
    const now = new Date();
    $('#utc').textContent = now.toISOString().slice(11, 19) + 'Z';
    $('#lcl').textContent = now.toTimeString().slice(0, 8);
    $('#sw').textContent = clock(elapsed());
    const left = cd.end ? cd.end - Date.now() : cd.left;
    $('#cd').textContent = clock(Math.max(0, left));
    const done = cd.end && left <= 0;
    $('#cd').classList.toggle('done', Boolean(done));
    if (done) { cd = { ...cd, end: null, left: 0 }; try { navigator.vibrate && navigator.vibrate(300); } catch (_) { /* */ } }
  };
  drawLaps();
  tick();
  const timer = setInterval(tick, 100);
  return { destroy() { clearInterval(timer); } };
}
