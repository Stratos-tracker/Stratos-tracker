// Full-screen flight dashboard, opened from the live tracking card. The Flight
// Deck pushes a snapshot with update(); this module owns the clock, the sky and
// the drawing. Every value shown is real or a dash.
import { sunTimes, sunElevation } from './lib/sun.js';
import { whereOver } from './lib/whereover.js';

const CSS = `
@font-face{font-family:'Inter';src:url(fonts/InterVariable.woff2) format('woff2');font-weight:100 900;font-display:swap}
#fdash{position:fixed;inset:0;z-index:9000;display:grid;grid-template-rows:auto 1fr auto auto;gap:clamp(12px,2.4vh,28px);padding:clamp(16px,3.2vh,40px) clamp(18px,3.6vw,64px);color:#f1f6fc;font-family:'Inter',var(--s-font,system-ui);font-feature-settings:'cv11','ss01';overflow:hidden;isolation:isolate;animation:fdIn .32s cubic-bezier(.2,.7,.3,1)}
@keyframes fdIn{from{opacity:0;transform:scale(1.02)}to{opacity:1;transform:none}}
#fdash[hidden]{display:none}
#fdash .fd-sky,#fdash .fd-sky i{position:absolute;inset:0;z-index:-2;transition:opacity 2s linear}
#fdash .fd-night{background:radial-gradient(120% 90% at 50% 120%,#13213f 0%,#070d1d 55%,#03060f 100%)}
#fdash .fd-dusk{background:radial-gradient(130% 70% at 50% 118%,#e0793a 0%,#7a3f63 26%,#28224f 52%,#0a1027 100%)}
#fdash .fd-day{background:radial-gradient(130% 100% at 50% 115%,#4f8fd0 0%,#1f5596 40%,#0d2a55 100%)}
#fdash .fd-stars{background-image:radial-gradient(1px 1px at 12% 18%,#fff 50%,transparent 51%),radial-gradient(1px 1px at 27% 62%,#cfe 50%,transparent 51%),radial-gradient(1.4px 1.4px at 41% 9%,#fff 50%,transparent 51%),radial-gradient(1px 1px at 58% 33%,#fff 50%,transparent 51%),radial-gradient(1px 1px at 73% 14%,#dff 50%,transparent 51%),radial-gradient(1.4px 1.4px at 86% 48%,#fff 50%,transparent 51%),radial-gradient(1px 1px at 93% 8%,#fff 50%,transparent 51%),radial-gradient(1px 1px at 6% 44%,#fff 50%,transparent 51%),radial-gradient(1px 1px at 64% 71%,#cde 50%,transparent 51%),radial-gradient(1px 1px at 35% 38%,#fff 50%,transparent 51%);background-size:620px 420px;opacity:.0}
#fdash::after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(180deg,rgba(2,6,16,.55),rgba(2,6,16,0) 30%,rgba(2,6,16,0) 60%,rgba(2,6,16,.6))}
#fdash .fd-top{display:flex;align-items:center;gap:14px;min-width:0}
#fdash .fd-mark{width:34px;height:34px;flex:0 0 auto;background:#e8f2ff;-webkit-mask:url(images/stratos-wing.png) center/contain no-repeat;mask:url(images/stratos-wing.png) center/contain no-repeat}
#fdash .fd-id{display:flex;flex-direction:column;min-width:0}
#fdash .fd-id b{font-size:clamp(18px,2.2vw,26px);font-weight:700;letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#fdash .fd-id span{font-size:13px;color:rgba(225,236,250,.72);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#fdash .fd-live{margin-left:6px;display:inline-flex;align-items:center;gap:7px;padding:5px 11px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:.14em;background:rgba(74,222,128,.12);color:#86efac;border:1px solid rgba(74,222,128,.35)}
#fdash .fd-live i{width:7px;height:7px;border-radius:50%;background:#4ade80;box-shadow:0 0 0 0 rgba(74,222,128,.6);animation:fdPulse 2s infinite}
@keyframes fdPulse{70%{box-shadow:0 0 0 8px rgba(74,222,128,0)}100%{box-shadow:0 0 0 0 rgba(74,222,128,0)}}
#fdash .fd-sp{flex:1}
#fdash .fd-x{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(8,14,30,.45);color:#e6eef8;font:600 13px 'Inter',var(--s-font,system-ui);cursor:pointer;backdrop-filter:blur(10px)}
#fdash .fd-x:hover{background:rgba(255,255,255,.12)}
#fdash .fd-x:focus-visible{outline:2px solid #7cc8ff;outline-offset:2px}
#fdash .fd-x kbd{font:600 11px var(--s-font-mono,monospace);padding:2px 6px;border-radius:5px;background:rgba(255,255,255,.12)}
#fdash .fd-hero{display:grid;grid-template-columns:1.3fr 1fr;align-items:end;gap:clamp(16px,3vw,48px);min-height:0}
#fdash .fd-lbl{display:block;font-size:12px;font-weight:700;letter-spacing:.2em;color:rgba(214,229,247,.66);text-transform:uppercase;margin-bottom:6px}
#fdash .fd-clock{font-size:clamp(64px,11vw,176px);font-weight:200;line-height:.92;letter-spacing:-.045em;font-variant-numeric:tabular-nums;white-space:nowrap}
#fdash .fd-clock small{font-size:.36em;font-weight:300;color:rgba(214,229,247,.7);margin-left:.12em}
#fdash .fd-clock em{font-style:normal;font-size:.3em;font-weight:600;color:#7cc8ff;margin-left:.15em;letter-spacing:.04em}
#fdash .fd-date{margin-top:12px;font-size:clamp(15px,1.6vw,22px);font-weight:500;letter-spacing:.08em;color:rgba(230,239,250,.86)}
#fdash .fd-over{display:flex;align-items:center;gap:14px;margin-top:clamp(14px,2.2vh,26px);min-width:0}
#fdash .fd-over svg{width:clamp(30px,2.6vw,40px);height:auto;flex:0 0 auto;color:#7cc8ff}
#fdash .fd-over>div{min-width:0}
#fdash .fd-over .fd-lbl{margin-bottom:2px}
#fdash .fd-over b{display:block;font-size:clamp(22px,2.6vw,38px);font-weight:600;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#fdash .fd-over span[data-k]{display:block;font-size:clamp(13px,1.2vw,16px);color:rgba(214,229,247,.75);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#fdash .fd-eta{justify-self:end;text-align:right}
#fdash .fd-eta .fd-big{font-size:clamp(44px,6.4vw,104px);font-weight:300;line-height:.95;letter-spacing:-.035em;font-variant-numeric:tabular-nums;background:linear-gradient(180deg,#bfe6ff,#5fb6f5);-webkit-background-clip:text;background-clip:text;color:transparent}
#fdash .fd-eta .fd-big em{font-style:normal;font-size:.4em;font-weight:600;margin-left:.1em}
#fdash .fd-eta p{margin:10px 0 0;font-size:clamp(13px,1.3vw,17px);color:rgba(225,236,250,.8);font-variant-numeric:tabular-nums}
#fdash .fd-eta p b{color:#fff;font-weight:600}
#fdash .fd-route{position:relative}
#fdash .fd-route svg{display:block;width:100%;height:auto;max-height:30vh;overflow:visible}
#fdash .fd-ends{display:flex;justify-content:space-between;align-items:flex-end;margin-top:-6px;gap:16px}
#fdash .fd-end b{display:block;font-size:clamp(28px,3.6vw,52px);font-weight:700;letter-spacing:.06em;line-height:1}
#fdash .fd-end span{display:block;margin-top:4px;font-size:13px;color:rgba(214,229,247,.7);max-width:32vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#fdash .fd-end.r{text-align:right}
#fdash .fd-mid{text-align:center;font-variant-numeric:tabular-nums}
#fdash .fd-mid b{display:block;font-size:clamp(22px,2.4vw,34px);font-weight:600}
#fdash .fd-mid span{font-size:13px;color:rgba(214,229,247,.72)}
#fdash .fd-cards{display:grid;grid-template-columns:1fr 1.5fr 1fr 1.25fr;gap:clamp(10px,1.4vw,18px)}
#fdash .fd-card{position:relative;padding:clamp(14px,1.8vh,20px) clamp(14px,1.4vw,22px);border-radius:18px;background:linear-gradient(180deg,rgba(255,255,255,.09),rgba(255,255,255,.035));border:1px solid rgba(255,255,255,.12);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);min-width:0}
#fdash .fd-card .fd-v{font-size:clamp(24px,2.6vw,38px);font-weight:500;font-variant-numeric:tabular-nums;line-height:1.05;white-space:nowrap}
#fdash .fd-card .fd-v em{font-style:normal;font-size:.5em;font-weight:600;color:rgba(214,229,247,.75);margin-left:.15em}
#fdash .fd-card .fd-s{margin-top:6px;font-size:13px;color:rgba(214,229,247,.74);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#fdash .fd-ico{position:absolute;top:14px;right:16px;width:22px;height:22px;color:rgba(214,229,247,.55)}
#fdash .fd-rise .fd-ico{color:#fbbf68}#fdash .fd-set .fd-ico{color:#fb8f5a}
#fdash .fd-sun svg{display:block;width:100%;height:auto;max-height:84px;margin-top:2px}
#fdash .fd-sun .fd-s{text-align:center}
#fdash .fd-apt .fd-v{letter-spacing:.06em}
#fdash .fd-plane{transition:transform 1s linear}
/* Theme toggle: the icon of the current theme, a moon on black and a sun on white. */
#fdash .fd-theme{position:relative;width:48px;height:48px;padding:0;border:0;background:none;cursor:pointer;border-radius:50%}
#fdash .fd-theme:focus-visible{outline:2px solid #7cc8ff;outline-offset:2px}
#fdash .fd-theme img{position:absolute;inset:6px;width:36px;height:36px;transition:transform .55s cubic-bezier(.3,1.4,.5,1),opacity .35s ease}
#fdash .fd-theme .fd-i-sun{opacity:0;transform:rotate(-120deg) scale(.3)}
#fdash.fd-light .fd-theme .fd-i-moon{opacity:0;transform:rotate(120deg) scale(.3)}
#fdash.fd-light .fd-theme .fd-i-sun{opacity:1;transform:none}
#fdash .fd-wash{position:absolute;z-index:-1;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;pointer-events:none;transform:scale(0);opacity:0}
#fdash .fd-wash.go{animation:fdWash .7s cubic-bezier(.55,0,.25,1) forwards}
@keyframes fdWash{0%{transform:scale(0);opacity:1}55%{opacity:1}100%{transform:scale(var(--fd-r,200));opacity:0}}
#fdash.fd-switching,#fdash.fd-switching *{transition:color .5s ease,background-color .5s ease,border-color .5s ease,fill .5s ease,stroke .5s ease,opacity .5s ease!important}
#fdash.fd-switching .fd-sky i{transition:opacity .4s ease .32s!important}
#fdash.fd-switching .fd-theme img{transition:transform .55s cubic-bezier(.3,1.4,.5,1),opacity .35s ease!important}
/* White theme */
#fdash.fd-light{color:#0d1726}
#fdash.fd-light .fd-sky{background:radial-gradient(120% 90% at 50% 115%,#ffffff 0%,#eef3f9 55%,#e3eaf3 100%)}
#fdash.fd-light .fd-sky i{opacity:0!important}
#fdash.fd-light::after{opacity:0}
#fdash.fd-light .fd-mark{background:#0d1726}
#fdash.fd-light .fd-id span,#fdash.fd-light .fd-lbl,#fdash.fd-light .fd-clock small,#fdash.fd-light .fd-date,#fdash.fd-light .fd-over span[data-k],#fdash.fd-light .fd-eta p,#fdash.fd-light .fd-end span,#fdash.fd-light .fd-mid span,#fdash.fd-light .fd-card .fd-v em,#fdash.fd-light .fd-card .fd-s,#fdash.fd-light .fd-ico{color:rgba(13,23,38,.62)}
#fdash.fd-light .fd-clock em,#fdash.fd-light .fd-over svg{color:#1d6fd8}
#fdash.fd-light .fd-eta .fd-big{background-image:linear-gradient(180deg,#2f86ea,#0b4fa8)}
#fdash.fd-light .fd-eta p b{color:#0d1726}
#fdash.fd-light .fd-live{background:rgba(22,163,74,.1);color:#15803d;border-color:rgba(22,163,74,.35)}
#fdash.fd-light .fd-x{border-color:rgba(13,23,38,.16);background:rgba(255,255,255,.75);color:#0d1726}
#fdash.fd-light .fd-x:hover{background:#fff}
#fdash.fd-light .fd-x kbd{background:rgba(13,23,38,.08)}
#fdash.fd-light .fd-card{background:rgba(255,255,255,.78);border-color:rgba(13,23,38,.08);box-shadow:0 1px 2px rgba(13,23,38,.06),0 8px 24px rgba(13,23,38,.06)}
#fdash.fd-light .fd-rise .fd-ico{color:#d97706}#fdash.fd-light .fd-set .fd-ico{color:#ea580c}
#fdash.fd-light svg [stroke^="rgba(255"]{stroke:rgba(13,23,38,.22)}
#fdash.fd-light svg [stroke="#e2ecf7"]{stroke:#0d1726}
#fdash.fd-light .fd-plane path{fill:#0d1726}
#fdash.fd-light .fd-plane circle{fill:rgba(29,111,216,.14)}
#fdash.fd-light [data-k="glow"]{opacity:.3}
@media (max-width:900px){#fdash .fd-hero{grid-template-columns:1fr}#fdash .fd-eta{justify-self:start;text-align:left}#fdash .fd-cards{grid-template-columns:1fr 1fr}#fdash{grid-template-rows:auto auto auto auto;overflow:auto}}
/* Portrait screens (vertical monitors, phones): one column, everything sized off the width. */
@media (max-aspect-ratio:1/1){#fdash{grid-template-rows:auto auto 1fr auto;gap:clamp(16px,2.4vh,44px)}#fdash .fd-hero{grid-template-columns:1fr;gap:clamp(24px,4vh,72px)}#fdash .fd-eta{justify-self:start;text-align:left}#fdash .fd-clock{font-size:clamp(72px,19vw,280px)}#fdash .fd-date{font-size:clamp(15px,2.6vw,34px)}#fdash .fd-over b{font-size:clamp(22px,4.6vw,60px)}#fdash .fd-over span[data-k],#fdash .fd-eta p{font-size:clamp(13px,2.1vw,26px)}#fdash .fd-over svg{width:clamp(30px,5vw,64px)}#fdash .fd-eta .fd-big{font-size:clamp(52px,12vw,180px)}#fdash .fd-lbl{font-size:clamp(12px,1.5vw,18px)}#fdash .fd-route{align-self:center}#fdash .fd-route svg{max-height:none}#fdash .fd-end b{font-size:clamp(28px,6vw,84px)}#fdash .fd-end span,#fdash .fd-mid span,#fdash .fd-card .fd-s,#fdash .fd-id span{font-size:clamp(13px,1.9vw,24px)}#fdash .fd-end span{max-width:40vw}#fdash .fd-mid b{font-size:clamp(22px,4vw,56px)}#fdash .fd-cards{grid-template-columns:1fr 1fr}#fdash .fd-card .fd-v{font-size:clamp(26px,5.4vw,72px)}#fdash .fd-sun svg{max-height:150px}#fdash .fd-ico{width:clamp(22px,2.6vw,34px);height:clamp(22px,2.6vw,34px)}}
@media (prefers-reduced-motion:reduce){#fdash,#fdash .fd-live i{animation:none}#fdash .fd-plane,#fdash .fd-sky i,#fdash .fd-theme img{transition:none}#fdash .fd-wash{display:none}}
`;

const ICON = {
  rise: '<svg class="fd-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 18h16M7 14a5 5 0 0 1 10 0M12 3v4M9.5 5.5 12 3l2.5 2.5M4.5 11l1.5 1M19.5 11 18 12"/></svg>',
  set: '<svg class="fd-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 18h16M7 14a5 5 0 0 1 10 0M12 3v4M9.5 4.5 12 7l2.5-2.5M4.5 11l1.5 1M19.5 11 18 12"/></svg>',
  apt: '<svg class="fd-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg>',
};

const pad = n => String(n).padStart(2, '0');
const z = ms => { const d = new Date(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
const loc = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm'; };
/** 'h:mm' time-to-go -> milliseconds, or null. */
export function eteMs(text) {
  const m = /^(\d+):(\d{2})$/.exec(String(text || '').trim());
  return m ? (Number(m[1]) * 60 + Number(m[2])) * 60000 : null;
}

let root = null, data = {}, timer = 0, wentFull = false, lastFocus = null;

function build() {
  if (!document.getElementById('fdash-css')) {
    const st = document.createElement('style'); st.id = 'fdash-css'; st.textContent = CSS; document.head.appendChild(st);
  }
  root = document.createElement('div');
  root.id = 'fdash'; root.hidden = true;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Flight dashboard');
  root.innerHTML = `<div class="fd-sky" aria-hidden="true"><i class="fd-night"></i><i class="fd-dusk"></i><i class="fd-day"></i><i class="fd-stars"></i></div><span class="fd-wash" aria-hidden="true"></span>
  <header class="fd-top"><span class="fd-mark" aria-hidden="true"></span><div class="fd-id"><b data-k="callsign">—</b><span data-k="sub"></span></div><span class="fd-live"><i></i>LIVE</span><span class="fd-sp"></span>
    <button type="button" class="fd-theme" data-fd-theme><img class="fd-i-moon" src="images/fd-moon.png" alt=""><img class="fd-i-sun" src="images/fd-sun.png" alt=""></button>
    <button type="button" class="fd-x" data-fd-close>Exit <kbd>Esc</kbd></button></header>
  <section class="fd-hero"><div><span class="fd-lbl">Zulu time</span><div class="fd-clock" data-k="clock">--:--</div><div class="fd-date" data-k="date"></div>
    <div class="fd-over"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.4 5.6 12 3z"/></svg>
      <div><span class="fd-lbl">Flying over</span><b data-k="over">—</b><span data-k="overSub"></span></div></div></div>
    <div class="fd-eta"><span class="fd-lbl">Estimated arrival</span><div class="fd-big" data-k="eta">--:--</div><p data-k="etaSub"></p></div></section>
  <section class="fd-route" aria-label="Route progress">
    <svg viewBox="0 0 1000 200" role="img" aria-label="Progress along the route" data-k="routeSvg">
      <defs><linearGradient id="fdProg" x1="0" x2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#67e8f9"/></linearGradient>
        <filter id="fdGlow" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="5"/></filter></defs>
      <path d="M40 180 Q500 -10 960 180" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="3" stroke-dasharray="2 10" stroke-linecap="round"/>
      <path data-k="glow" d="M40 180 Q500 -10 960 180" pathLength="100" fill="none" stroke="#5fb6f5" stroke-width="10" stroke-linecap="round" filter="url(#fdGlow)" opacity=".55" stroke-dasharray="0 100"/>
      <path data-k="prog" d="M40 180 Q500 -10 960 180" pathLength="100" fill="none" stroke="url(#fdProg)" stroke-width="4" stroke-linecap="round" stroke-dasharray="0 100"/>
      <circle cx="40" cy="180" r="7" fill="#3b82f6"/><circle cx="960" cy="180" r="7" fill="none" stroke="#e2ecf7" stroke-width="2.5"/>
      <g class="fd-plane" data-k="plane"><circle r="20" fill="rgba(103,232,249,.16)"/><path d="M0-15 2.2-4.5 13 2v3L2.2 2.4 1.5 10 5 12.6V15L0 13.6-5 15v-2.4L-1.5 10-2.2 2.4-13 5V2l10.8-6.5z" fill="#fff" transform="rotate(90)"/></g>
    </svg>
    <div class="fd-ends"><div class="fd-end"><b data-k="dep">—</b><span data-k="depName"></span></div>
      <div class="fd-mid"><b data-k="pct">—</b><span data-k="nm"></span></div>
      <div class="fd-end r"><b data-k="arr">—</b><span data-k="arrName"></span></div></div>
  </section>
  <section class="fd-cards">
    <div class="fd-card fd-rise">${ICON.rise}<span class="fd-lbl">Sunrise</span><div class="fd-v" data-k="rise">—</div><div class="fd-s" data-k="riseL"></div></div>
    <div class="fd-card fd-sun"><span class="fd-lbl">Daylight at your position</span>
      <svg viewBox="0 0 300 92" aria-hidden="true"><path d="M20 84 A130 70 0 0 1 280 84" fill="none" stroke="rgba(255,255,255,.2)" stroke-width="2" stroke-dasharray="3 6"/><line x1="8" y1="84" x2="292" y2="84" stroke="rgba(255,255,255,.28)" stroke-width="1.5"/><path data-k="sunTrail" d="" fill="none" stroke="#fbbf68" stroke-width="3" stroke-linecap="round"/><g data-k="sunDot"><circle r="13" fill="rgba(251,191,104,.22)"/><circle r="7" fill="#fcd38a"/></g></svg>
      <div class="fd-s" data-k="sunTxt"></div></div>
    <div class="fd-card fd-set">${ICON.set}<span class="fd-lbl">Sunset</span><div class="fd-v" data-k="set">—</div><div class="fd-s" data-k="setL"></div></div>
    <div class="fd-card fd-apt">${ICON.apt}<span class="fd-lbl">Nearest airport</span><div class="fd-v" data-k="apt">—</div><div class="fd-s" data-k="aptSub"></div></div>
  </section>`;
  document.body.appendChild(root);
  root.querySelector('[data-fd-close]').addEventListener('click', close);
  root.querySelector('[data-fd-theme]').addEventListener('click', switchTheme);
  setTheme(readTheme());
  document.addEventListener('keydown', e => { if (root && !root.hidden && e.key === 'Escape') { e.preventDefault(); close(); } });
  document.addEventListener('fullscreenchange', () => { if (root && !root.hidden && wentFull && !document.fullscreenElement) close(); });
}

const $k = k => root.querySelector(`[data-k="${k}"]`);
const utcOff = h => 'UTC' + (h < 0 ? '−' : '+') + Math.floor(Math.abs(h)) + (Math.abs(h) % 1 ? ':' + pad(Math.round(Math.abs(h) % 1 * 60)) : '');
const coords = (lat, lon) => `${Math.abs(lat).toFixed(2)}°${lat < 0 ? 'S' : 'N'}  ${Math.abs(lon).toFixed(2)}°${lon < 0 ? 'W' : 'E'}`;
function set(k, v) { const e = $k(k); if (e && e.textContent !== v) e.textContent = v; }
function html(k, v) { const e = $k(k); if (e && e.innerHTML !== v) e.innerHTML = v; }

function paint() {
  if (!root || root.hidden) return;
  const now = Date.now(), d = new Date(now), has = Number.isFinite(data.lat) && Number.isFinite(data.lon);
  html('clock', `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}<small>${pad(d.getUTCSeconds())}</small><em>Z</em>`);
  set('date', d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).toUpperCase() + '  ·  YOUR TIME ' + loc(now));
  set('callsign', data.callsign || 'Your aircraft');
  set('sub', [data.aircraft, data.alt != null && data.alt !== '' ? data.alt + ' ft' : '', data.gs ? data.gs + ' kt' : '', data.hdg ? 'HDG ' + String(data.hdg).replace(/°$/, '') + '°' : ''].filter(Boolean).join('  ·  '));

  const ete = eteMs(data.ete);
  if (ete != null) {
    const at = now + ete;
    html('eta', esc(z(at)) + '<em>Z</em>');
    // Arrival airport time needs the destination's UTC offset (from the SimBrief plan); without it we don't guess.
    const tz = Number.isFinite(data.arrTz) ? data.arrTz : null;
    html('etaSub', `<b>${dur(ete)}</b> to go  ·  ${esc(loc(at))} your time` + (tz == null ? '' : `<br>Arrival airport time <b>${esc(z(at + tz * 3600000))}</b>  ·  ${esc(utcOff(tz))}`));
  } else { html('eta', '--:--<em>Z</em>'); set('etaSub', 'No destination to time yet'); }

  set('dep', data.dep || '—'); set('arr', data.arr || '—');
  set('depName', data.depName || ''); set('arrName', data.arrName || '');
  const pct = Number.isFinite(data.pct) ? Math.max(0, Math.min(100, data.pct)) : null;
  set('pct', pct == null ? '—' : Math.round(pct) + '%');
  set('nm', data.leftNm != null ? `${Math.round(data.leftNm).toLocaleString()} nm to go` + (Number.isFinite(data.totalNm) && data.totalNm > data.leftNm ? `  ·  ${Math.round(data.totalNm - data.leftNm).toLocaleString()} flown` : '') : 'No route loaded');
  const p = pct == null ? 0 : pct;
  $k('prog').setAttribute('stroke-dasharray', `${p} 100`);
  $k('glow').setAttribute('stroke-dasharray', `${p} 100`);
  // Quadratic Bezier point and tangent for the plane.
  const t = p / 100, x = (1 - t) ** 2 * 40 + 2 * (1 - t) * t * 500 + t * t * 960, y = (1 - t) ** 2 * 180 + 2 * (1 - t) * t * -10 + t * t * 180;
  const dx = 2 * (1 - t) * 460 + 2 * t * 460, dy = 2 * (1 - t) * -190 + 2 * t * 190;
  $k('plane').setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1)})`);

  // Sun and sky, at the aircraft.
  const sky = { night: 1, dusk: 0, day: 0, stars: 1 };
  if (has) {
    const s = sunTimes(now, data.lat, data.lon), el = sunElevation(now, data.lat, data.lon);
    sky.day = Math.max(0, Math.min(1, (el - 2) / 10));
    sky.dusk = Math.max(0, 1 - Math.abs(el) / 9) * (1 - sky.day);
    sky.night = 1;
    sky.stars = Math.max(0, Math.min(1, (-el - 4) / 8));
    if (s.polar) {
      set('rise', '—'); set('set', '—');
      set('riseL', s.polar === 'day' ? 'Sun stays up today' : 'Sun stays down today'); set('setL', '');
    } else {
      html('rise', esc(z(s.rise)) + '<em>Z</em>'); set('riseL', loc(s.rise) + ' your time');
      html('set', esc(z(s.set)) + '<em>Z</em>'); set('setL', loc(s.set) + ' your time');
    }
    const f = s.polar === 'day' ? 0.5 : s.polar ? null : (now - s.rise) / (s.set - s.rise);
    const up = f != null && f >= 0 && f <= 1;
    const ang = Math.PI * (1 - (up ? f : f < 0 ? 0 : 1));
    const cx = 150 + 130 * Math.cos(ang), cy = 84 - 70 * Math.sin(ang);
    $k('sunDot').setAttribute('transform', `translate(${cx.toFixed(1)} ${cy.toFixed(1)})`);
    $k('sunDot').style.opacity = up ? '1' : '.35';
    $k('sunTrail').setAttribute('d', up ? `M20 84 A130 70 0 0 1 ${cx.toFixed(1)} ${cy.toFixed(1)}` : '');
    set('sunTxt', s.polar ? (s.polar === 'day' ? 'Midnight sun' : 'Polar night')
      : up ? `${dur(s.set - now)} of daylight left · sun ${Math.round(el)}° up`
      : now < s.rise ? `Sun rises in ${dur(s.rise - now)} · ${dur(s.set - s.rise)} of daylight` : `Sun set ${dur(now - s.set)} ago · ${Math.round(-el)}° below`);
  } else {
    ['rise', 'set'].forEach(k => set(k, '—')); set('riseL', 'Waiting for position'); set('setL', ''); set('sunTxt', 'Waiting for your position');
  }
  const layers = root.querySelectorAll('.fd-sky i');
  layers[1].style.opacity = sky.dusk.toFixed(2); layers[2].style.opacity = sky.day.toFixed(2); layers[3].style.opacity = sky.stars.toFixed(2);

  paintOver(has, now);

  if (data.near) {
    set('apt', data.near.id);
    set('aptSub', [data.near.name, Math.round(data.near.nm) + ' nm', data.near.brg != null ? String(Math.round(data.near.brg)).padStart(3, '0') + '°' : ''].filter(Boolean).join('  ·  '));
  } else { set('apt', '—'); set('aptSub', has ? 'No airport data loaded' : 'Waiting for position'); }
}

// Where the aircraft is: country/continent or sea from the bundled outlines,
// redone only after it moves; the city is one network lookup at most a minute
// apart and only over land. Nothing here runs while the dashboard is closed.
let geo = null, city = { lat: NaN, lon: NaN, at: 0, text: '', sub: '', ctrl: null };
const moved = (a, lat, lon, deg) => !a || !(Math.abs(a.lat - lat) < deg && Math.abs(a.lon - lon) < deg);

function lookupCity(lat, lon, now) {
  if (city.ctrl || now - city.at < 60000 || !moved(city, lat, lon, 0.15)) return;
  city.at = now; city.lat = lat; city.lon = lon;
  const ctrl = city.ctrl = new AbortController();
  fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&localityLanguage=en`, { signal: ctrl.signal })
    .then(r => r.ok ? r.json() : null)
    .then(j => { city.text = (j && (j.city || j.locality)) || ''; city.sub = (j && j.principalSubdivision) || ''; })
    .catch(() => {})
    .finally(() => { if (city.ctrl === ctrl) city.ctrl = null; });
}

function paintOver(has, now) {
  if (!has) { set('over', '—'); set('overSub', 'Waiting for position'); return; }
  const { lat, lon } = data;
  if (moved(geo, lat, lon, 0.02)) geo = { lat, lon, res: whereOver(window.STRATOS_WORLD, lat, lon) };
  const r = geo.res;
  if (!r) { set('over', '—'); set('overSub', 'Map outlines not loaded'); return; }
  if (r.kind === 'water') { set('over', r.name); set('overSub', 'Open water  ·  ' + coords(lat, lon)); return; }
  lookupCity(lat, lon, now);
  const near = city.text && !moved(city, lat, lon, 0.6);
  set('over', near ? city.text : r.country);
  set('overSub', [near ? city.sub : '', near ? r.country : '', r.continent].filter(Boolean).join('  ·  '));
}

const THEME_KEY = 'stratos.fdash.theme';
const readTheme = () => { try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch (_) { return 'dark'; } };
function setTheme(theme) {
  root.classList.toggle('fd-light', theme === 'light');
  const b = root.querySelector('[data-fd-theme]');
  b.setAttribute('aria-label', theme === 'light' ? 'White dashboard. Switch to black' : 'Black dashboard. Switch to white');
  b.title = theme === 'light' ? 'Switch to black' : 'Switch to white';
}
let switchTimer = 0;
/** A wash of the new background grows from the toggle while every colour eases across. */
function switchTheme() {
  const next = root.classList.contains('fd-light') ? 'dark' : 'light';
  try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* private mode */ }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setTheme(next); return; }
  const btn = root.querySelector('[data-fd-theme]').getBoundingClientRect(), box = root.getBoundingClientRect(), wash = root.querySelector('.fd-wash');
  const x = btn.left + btn.width / 2 - box.left, y = btn.top + btn.height / 2 - box.top;
  wash.style.left = x + 'px'; wash.style.top = y + 'px';
  wash.style.setProperty('--fd-r', String(Math.ceil(Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y)) / 10)));
  wash.style.background = next === 'light' ? '#f3f6fa' : '#070d1d';
  wash.classList.remove('go'); void wash.offsetWidth; wash.classList.add('go');
  clearTimeout(switchTimer);
  root.classList.add('fd-switching');
  setTheme(next);
  switchTimer = setTimeout(() => { root.classList.remove('fd-switching'); wash.classList.remove('go'); }, 800);
}

export function isOpen() { return !!root && !root.hidden; }
export function update(next) { data = next || {}; }
export function open(next) {
  if (!root) build();
  if (next) data = next;
  lastFocus = document.activeElement;
  root.hidden = false;
  paint();
  clearInterval(timer); timer = setInterval(paint, 1000);
  root.querySelector('[data-fd-close]').focus();
  wentFull = false;
  if (!document.fullscreenElement && root.requestFullscreen) root.requestFullscreen().then(() => { wentFull = true; }).catch(() => {});
}
export function close() {
  if (!root || root.hidden) return;
  root.hidden = true; clearInterval(timer);
  if (city.ctrl) { city.ctrl.abort(); city.ctrl = null; city.at = 0; }
  if (wentFull && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  wentFull = false;
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
