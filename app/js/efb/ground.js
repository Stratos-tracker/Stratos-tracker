/* EFB · Ground services. Shows what the ground crew is doing and sends one request
 * per press. The page only knows the bridge's own format (stratos_ground.py), not
 * GSX's, so another ground crew can fill it later.
 */

import { currentPlan, esc, fmtUtc, liveSnapshot } from './common.js';
import { glyph } from './icons.js';
import { familyImage, normaliseType } from '../lib/aircraft.js';
import { fmtWeight } from '../lib/flightsummary.js';
import { BridgeAuthError, groundAnswer, groundRequest, groundState } from '../bridge.js';

const POLL_MS = 1000;
const REFUSED_MS = 10000;

const SERVICES = [
  ['deboarding', 'Deboarding', 'deboard'], ['refuelling', 'Refuelling', 'fuel'], ['catering', 'Catering', 'meal'],
  ['boarding', 'Boarding', 'board'], ['deice', 'De-icing', 'snow'], ['pushback', 'Pushback', 'tug'],
];
// In metres, by picture: span, length, half the body's width, how far aft of the nose the door rows and the hold doors are (minus: a hold on the
// left), where the fuel truck and the right de-icing truck stand (right, aft), and how far aft the De-icing label is.
// shortcut: one size per family (737-800, 777-300ER and so on) and doors to within a metre or two; add a row when a variant needs its own.
const AIRCRAFT = {
  a319: [35.8, 33.8, 2, [5, 25.8], [8.3, 19.4], [9.8, 12], [15.3, 23.9], 13.8],
  a320neo: [35.8, 37.6, 2, [5, 29.6], [8.3, 22.9], [9.6, 12.4], [15.3, 26.5], 16.8],
  a321: [34.1, 44.5, 2, [4.7, 36.3], [9, 29.8], [9.8, 17.6], [15.3, 29.4], 19.9],
  b737: [35.8, 39.5, 1.9, [5, 32], [8.6, 26.6], [8.8, 14.9], [15.3, 26.8], 17.4],
  b757: [38, 47.3, 1.9, [5.3, 14.1, 37.9], [9.6, 32.5], [10.8, 19.6], [15.3, 32.4], 21.7],
  b767: [47.6, 54.9, 2.5, [5.9, 42.1], [11.5, 35.5], [12.2, 22.2], [17.9, 37.4], 24.7],
  b764: [51.9, 61.4, 2.5, [6, 48.6], [12, 42], [12.2, 25.5], [19.5, 41.4], 28.8],
  b777: [64.8, 73.9, 3.1, [6.6, 17, 59.7], [12, 52.5], [14.6, 31.5], [24.3, 49.1], 33.9],
  b787: [60.1, 62.8, 2.9, [6.6, 16.8, 49.6], [11.6, 43], [14.4, 26.8], [22.5, 42.7], 28.9],
  b78x: [60.1, 68.3, 2.9, [6.6, 19.9, 55.1], [11.6, 48], [14.4, 29.8], [22.5, 45.7], 32.4],
  b747: [64.4, 70.7, 3.2, [9.2, 18.9, 56.2], [14, 48.5], [16, 29.1], [24.2, 49.6], 31.6],
  a220: [35.1, 38.7, 1.8, [4.8, 31], [8.3, 25], [9.2, 14.3], [13.2, 26.2], 16.5],
  a330: [60.3, 63.7, 2.8, [6.6, 17.6, 51.4], [12, 44], [13.8, 25.6], [22.6, 42.7], 27.8],
  a340: [60.3, 63.7, 2.8, [6.6, 17.6, 51.4], [12, 44], [14.3, 25.9], [22.6, 42.7], 24.3],
  a350: [64.8, 66.8, 3, [6.8, 19.4, 52.5], [11.7, 47.1], [15.3, 28.4], [24.3, 45.4], 30.3],
  a35k: [64.8, 73.8, 3, [6.8, 23.2, 59.5], [11.7, 54.1], [15.3, 32.2], [24.3, 49.2], 34.7],
  a380: [79.8, 72.7, 3.6, [8, 45.2], [13, 40], [19.2, 25.8], [29.9, 46.7], 27],
  e190: [28.7, 36.2, 1.5, [4.5, 29], [7.7, 23.5], [8.5, 13.4], [10.8, 24.2], 15.8],
  at72: [27.1, 27.2, 1.4, [22.6], [-4.6], [7.9, 8.4], [10.1, 17.6], 9.7],
  dh8d: [28.4, 32.8, 1.3, [4, 25.6], [4], [8.4, 11.4], [10.6, 20.7], 12.5],
};
const PICTURES = [
  [/^$|^A(320|20N)$/, 'a320neo'], [/^A(318|319|19N)$/, 'a319'], [/^A(321|21N)$/, 'a321'], [/^B73|^B3[789X]M/, 'b737'], [/^B75/, 'b757'], [/^B764/, 'b764'], [/^B76|^A30|^A310/, 'b767'], [/^B77/, 'b777'], [/^B78X/, 'b78x'], [/^B78/, 'b787'], [/^B74/, 'b747'],
  [/^BCS/, 'a220'], [/^A33/, 'a330'], [/^A34/, 'a340'], [/^A35K/, 'a35k'], [/^A35/, 'a350'], [/^A38/, 'a380'], [/^E(17|75|19|29)/, 'e190'], [/^AT[47]/, 'at72'], [/^DH8/, 'dh8d'],
];
const STATES = {
  available: ['Ready', ''], unavailable: ['Not available', ''], skipped: ['Skipped', ''], requested: ['On the way', 'warn'],
  active: ['In progress', 'warn'], done: ['Done', 'good'], unknown: ['Not known', ''],
};

function offText(ground, error) {
  if (error instanceof BridgeAuthError) return ['This tablet is not paired with the PC', 'Pair it in Settings, then open GSX again.'];
  if (/returned 404/.test(error?.message)) return ['Stratos on the PC needs an update', 'This page needs a newer version of Stratos on the PC.'];
  if (error) return ['The PC is not answering', 'Start Stratos on the PC. This page connects by itself.'];
  if (!ground) return ['Connecting to the PC', ''];
  const { provider, simulator } = ground;
  return {
    'no-sim': ['No simulator connected', 'Start a flight in Microsoft Flight Simulator. This page connects by itself.'],
    'wrong-sim': [`Not available in ${simulator}`, `Ground services come from ${provider} in Microsoft Flight Simulator 2020 and 2024.`],
    offline: [`${provider} is not running`, `Start ${provider} in the simulator. If it is already running, update it and check that its Remote control server is enabled.`],
    outdated: [`This version of ${provider} is not supported yet`, 'Check for a Stratos update.'],
    starting: [`${provider} is starting`, 'The services appear here when it is ready.'],
  }[ground.status];
}

function progress({ what, hold, done, total, unit }) {
  const name = `${what === 'passengers' ? 'Passengers' : 'Cargo'}${hold ? `, ${hold}` : ''}`;
  const count = unit === '%' ? `${Math.round(done)}%` : `${done} of ${total}${unit ? ` ${unit}` : ''}`;
  return `<div class="gnd-count"><span>${esc(name)}</span>
    <div class="e-bar" role="progressbar" aria-label="${esc(name)}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><b style="width:${(done / total) * 100}%"></b></div><span>${esc(count)}</span></div>`;
}

/** Per service its label's place, then per vehicle: picture, metres right of the centre line, metres aft of the nose, turn in degrees, and the way it drives off. */
function crew(name, scale) {
  const [, , half, doors, holds, fuel, deice, label] = AIRCRAFT[name];
  // Catering takes the right-hand doors at both ends, unless a hold is there.
  const meals = [...new Set([doors[0], doors.at(-1)])].filter(aft => !holds.includes(aft));
  const cabin = [
    ...doors.map(aft => ['stairs', -half - 3.7, aft, 90, -12, 0]),
    ...holds.map(hold => ['belt', Math.sign(hold) * (half + 3.2), Math.abs(hold), Math.sign(hold) * -90, Math.sign(hold) * 14, 0]),
    ...(holds[1] ? [['train', half + 10, holds[1] + 5.4, 0, 0, 16]] : []),
  ];
  return {
    deboarding: [-16.3 * scale, doors.at(-1), cabin],
    boarding: [-16.3 * scale, doors[1] ? doors[0] : doors[0] - 6, cabin],
    catering: [16.4 * scale, meals[0], meals.map(aft => ['cater', half + 3.3, aft, -90, 14, 0])],
    refuelling: [Math.min(fuel[0] + 7.2 * scale, 16.8 * scale), fuel[1], [['fuel', ...fuel, 0, 14, 0]]],
    deice: [-16 * scale, label, [['deice', -deice[0], deice[1], 0, 0, 16], ['deice', ...deice, 0, 0, 16]]],
    pushback: [9.5 * scale, -3.6, [['push', 0, -3.8, 180, 0, -10]]],
  };
}

function stand(ground, type = '') {
  // shortcut: a type without a picture is its map silhouette at the A320's size and doors; draw it with scripts/ground-aircraft.py when one is wanted.
  const own = PICTURES.find(([types]) => types.test(type))?.[1];
  const [span, length] = AIRCRAFT[own || 'a320neo'];
  const wide = Math.max(span + 10.2, (length + 12.4) * 0.92); // room for the trucks, in the stand's own shape
  const services = Object.entries(crew(own || 'a320neo', wide / 46));
  const at = (id, right, aft) => {
    const state = (ground?.status === 'ready' && ground.services.find(item => item.id === id)?.state) || 'unavailable';
    return `data-spot="${id}" data-state="${state}" style="--x:${right.toFixed(1)};--y:${(aft - length / 2 + 3).toFixed(1)}`;
  };
  return `<div class="gnd-stand" aria-hidden="true" style="--wide:${wide.toFixed(1)};--span:${span}">
    ${services.map(([id, [, , cars]]) => cars.map(([picture, right, aft, turn, dx, dy]) => `<img class="gnd-car" src="images/ground/${picture}.webp" alt="" ${at(id, right, aft)};--turn:${turn}deg;--dx:${dx};--dy:${dy}">`).join('')).join('')}
    <img class="gnd-plane ${own ? '' : 'is-shape'}" src="${own ? `images/ground/${own}.webp` : familyImage(type)}" alt="">
    ${services.map(([id, [right, aft]]) => { const [, name, icon] = SERVICES.find(service => service[0] === id); return `<span class="gnd-tag" ${at(id, right, aft)}">${glyph(icon, 18)}<b>${name}</b></span>`; }).join('')}
  </div>`;
}

function flight(ofp) {
  if (!ofp) return '';
  const facts = [
    ['Departure', ofp.times?.depUtc && fmtUtc(ofp.times.depUtc)], ['Aircraft', ofp.aircraft?.icao],
    ['Passengers', ofp.weights?.pax], ['Block fuel', ofp.fuel?.block && fmtWeight(ofp.fuel.block, ofp.units)],
  ].filter(([, value]) => value);
  return `<section class="gnd-flight"><h2>${esc(ofp.flight?.callsign || 'Your flight')}<span>${esc([ofp.origin?.icao, ofp.destination?.icao].filter(Boolean).join(' to '))}</span></h2>
    <dl>${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></section>`;
}

function row([id, name, icon], ground, busy) {
  const service = ground.services.find(item => item.id === id) || { state: 'unavailable', progress: [], waitingFor: [] };
  const [label, tone] = service.waiting ? ['Waiting', 'warn'] : STATES[service.state] || STATES.unknown;
  const notes = [service.operator, service.waiting && service.waitingFor.length ? `Waiting for ${service.waitingFor.join(', ')}` : service.text];
  const badge = service.canRequest && service.state === 'available' ? '' : `<span class="e-badge ${tone}">${label}</span>`;
  const button = service.canRequest ? `<button class="e-btn" type="button" data-service="${id}" aria-label="Request ${name.toLowerCase()}" ${busy ? 'disabled' : ''}>Request</button>` : '';
  return `<div class="gnd-row" data-state="${esc(service.state)}">
    <i>${glyph(icon, 22)}</i>
    <div><b>${name}</b><small>${esc(notes.filter(Boolean).join(', '))}</small></div>
    <div class="gnd-do">${badge}${button}</div>
    ${service.progress.length ? `<div class="gnd-counts">${service.progress.map(progress).join('')}</div>` : ''}
  </div>`;
}

function question(ground, busy) {
  const asked = ground.question;
  if (!asked) return '';
  return `<section class="e-card"><h3>${esc(asked.title || `${ground.provider} is asking`)}${asked.subtitle ? `<em>${esc(asked.subtitle)}</em>` : ''}</h3>
    <div class="gnd-options">${asked.options.map((option, index) => (option.text
    ? `<button class="e-btn" type="button" data-answer="${index}" ${option.disabled || busy ? 'disabled' : ''}>${esc(option.text)}</button>` : '')).join('')}</div></section>`;
}

/** The whole page for one answer from the bridge. */
export function groundPage({ ground, error, refused, busy, ofp, type }) {
  const page = (ready, side) => `<div class="gnd">${stand(ready, type)}<div class="gnd-side">${side}</div></div>`;
  if (error || !ground || ground.status !== 'ready') {
    const [title, text] = offText(ground, error);
    return page(null, `${flight(ofp)}<div class="e-empty" role="status"><b>${esc(title)}</b><p>${esc(text)}</p></div>`);
  }
  return page(ground, `<div role="status">${refused || ground.message ? `<div class="e-notice ${refused ? 'warn' : ''}">${esc(refused || ground.message)}</div>` : ''}</div>
    ${question(ground, busy)}
    ${flight(ofp)}
    <section class="e-card"><h3>Services<em>${esc(ground.provider)}</em></h3>
      <div>${SERVICES.map(service => row(service, ground, busy)).join('')}</div></section>`);
}

export async function mount(root) {
  const view = { ground: null, error: null, refused: '', busy: false };
  let timer = null;
  let destroyed = false;
  let drawn = '';
  let refusedAt = 0;

  function paint() {
    const { ofp } = currentPlan();
    const type = normaliseType(liveSnapshot()?.telemetry?.aircraftType || ofp?.aircraft?.icao);
    const html = groundPage({ ...view, ofp, type });
    // Redrawing under a finger that is already down would lose the press.
    if (destroyed || html === drawn || (!view.busy && root.querySelector('button:active'))) return;
    const { service, answer } = document.activeElement?.dataset || {};
    const wasAsked = root.querySelector('.gnd-options');
    drawn = html;
    const next = document.createElement('template');
    next.innerHTML = html;
    const plane = from => from.querySelector('.gnd-plane')?.getAttribute('src');
    if (plane(root) === plane(next.content)) {
      // The stand stays, so its vehicles drive to their new place instead of jumping there.
      const spots = root.querySelectorAll('[data-spot]');
      next.content.querySelectorAll('[data-spot]').forEach((spot, index) => { spots[index].dataset.state = spot.dataset.state; });
      root.querySelector('.gnd-side').replaceWith(next.content.querySelector('.gnd-side'));
    } else root.replaceChildren(next.content);
    if (!wasAsked) root.querySelector('.gnd-options')?.scrollIntoView({ block: 'nearest' });
    if (service || answer) root.querySelector(service ? `[data-service="${service}"]` : `[data-answer="${answer}"]`)?.focus();
  }

  async function poll() {
    clearTimeout(timer);
    if (!view.busy) {
      if (Date.now() - refusedAt > REFUSED_MS) view.refused = '';
      try {
        const ground = await groundState();
        if (!view.busy) Object.assign(view, { ground, error: null });
      } catch (error) {
        view.error = error;
      }
      paint();
    }
    clearTimeout(timer);
    if (!destroyed && !document.hidden) timer = setTimeout(poll, POLL_MS);
  }

  async function send(ask) {
    if (view.busy) return;
    Object.assign(view, { busy: true, refused: '' });
    paint();
    try {
      view.ground = await ask();
    } catch (error) {
      view.refused = error instanceof TypeError ? 'The PC did not answer.' : error.message;
      refusedAt = Date.now();
    }
    view.busy = false;
    paint();
  }

  function onClick(event) {
    const button = event.target.closest('button');
    if (!button) return;
    const { service, answer } = button.dataset;
    if (service) void send(() => groundRequest(service));
    else if (answer) void send(() => groundAnswer(Number(answer), view.ground.question.options[answer].text));
  }

  root.addEventListener('click', onClick);
  document.addEventListener('visibilitychange', poll);
  paint();
  void poll();

  return {
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      root.removeEventListener('click', onClick);
      document.removeEventListener('visibilitychange', poll);
    },
  };
}
