/* EFB · Cabin announcements. Every press becomes one command to the bridge, which
 * plays it on the PC, or on this device when a phase is set to. A sentence is only
 * spoken when a recorded pack or a configured neural voice has it. Sound goes to
 * the PC's own output, not through X-Plane, which would need a plugin.
 */

import { connectionText, esc, onLive, currentPlan, liveSnapshot } from './common.js';
import { BridgeAuthError, cabinAudio, cabinControl, cabinPlay, cabinState } from '../bridge.js';
import {
  AIRLINE_PROFILES, ANNOUNCEMENTS, CABIN_PHASES, DEFAULT_CABIN_SETTINGS,
  VOICE_SLOTS, announcementById, cabinContext, cabinEvents, fillAnnouncement,
  loadCabinSettings, newCabinState, outputForPhase, profileName, saveCabinSettings,
} from '../lib/cabin.js';
import { resolveAirline } from '../lib/airlines.js';
import { glyph } from './icons.js';
import { tabs } from './ui.js';

const POLL_PLAYING_MS = 700;
const POLL_IDLE_MS = 2000;

const PLAY = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15L20 12z"/></svg>';

function clock(seconds) {
  const n = Math.max(0, Number(seconds) || 0);
  return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
}

function messageOf(error) {
  if (error instanceof BridgeAuthError) return 'This tablet is not paired with the PC. Pair it in Settings, then open Cabin again.';
  return !error || !error.message || /fetch/i.test(error.message) ? 'The PC is not answering. Start Stratos on the PC, then come back.' : error.message;
}

export async function mount(root, ctx) {
  let settings = loadCabinSettings();
  let bridge = null;
  let bridgeError = '';
  let playError = '';
  let busy = false;
  let autoBusy = false;
  let destroyed = false;
  let pollTimer = null;
  let lastSignature = '';
  let link = 'offline';
  let triggerState = newCabinState();
  let phaseTab = CABIN_PHASES[0].id;

  const plan = currentPlan();
  const snapshot = liveSnapshot();
  let context = cabinContext({
    ofp: plan && plan.ofp,
    live: snapshot && snapshot.telemetry,
    airlineName: profileName(settings) || resolveAirline({}, plan).airline?.name || '',
  });

  const save = patch => { settings = saveCabinSettings(patch); };
  const airlineName = () => profileName(settings) || resolveAirline({}, currentPlan()).airline?.name || '';
  const slotFor = kind => (kind === 'captain' ? settings.voices.captain : settings.voices.crew);
  const voiceInfo = id => (bridge && Array.isArray(bridge.voices) ? bridge.voices.find(v => v.slot === id) : null);
  const voiceAvailable = id => {
    const info = voiceInfo(id);
    if (!info) return false;
    return Boolean((bridge.provider && bridge.provider.configured) || info.recorded > 0);
  };
  // The EFB output plays on the tablet, so it does not need the PC's audio player.
  const outputOf = item => outputForPhase(settings, item.phase);
  const audioReady = item => Boolean(bridge && bridge.output && (bridge.output.available || (item && outputOf(item) === 'efb')) && bridge.ready);
  let tablet = null;   // { audio, url } while the tablet is playing an announcement itself
  const stopTablet = () => {
    if (!tablet) return;
    tablet.audio.pause();
    URL.revokeObjectURL(tablet.url);
    tablet = null;
  };
  async function playOnTablet() {
    stopTablet();
    try {
      const url = URL.createObjectURL(await cabinAudio());
      const audio = new Audio(url);
      audio.volume = settings.volume ?? 0.8;
      audio.addEventListener('ended', stopTablet);
      tablet = { audio, url };
      await audio.play();
    } catch (error) {
      stopTablet();
      playError = error && error.name === 'NotAllowedError'
        ? 'The tablet blocked the sound. Press the announcement again to play it here.'
        : messageOf(error);
      paintNotice();
    }
  }
  const slotFiles = slot => {
    const info = voiceInfo(slot);
    return (info && Array.isArray(info.files)) ? info.files : [];
  };
  const speaks = item => Boolean(bridge && ((bridge.provider && bridge.provider.configured)
    || slotFiles(slotFor(item.kind)).includes(item.id)));
  const filled = item => fillAnnouncement(item, context);

  /* ── bridge state ─────────────────────────────────────────────────── */

  async function refresh() {
    try {
      bridge = await cabinState();
      bridgeError = '';
    } catch (error) {
      bridgeError = messageOf(error);
    }
    if (destroyed) return;
    const signature = [bridgeError, bridge ? '1' : '0', bridge && bridge.ready,
      bridge && bridge.provider && bridge.provider.configured,
      bridge && bridge.pack && bridge.pack.name,
      bridge && bridge.voices ? bridge.voices.map(v => v.recorded).join(',') : ''].join('|');
    if (signature !== lastSignature) {
      lastSignature = signature;
      render();
    } else {
      paintPanel();
    }
    paintNotice();
    schedule();
  }

  function schedule() {
    clearTimeout(pollTimer);
    if (destroyed || document.hidden) return;
    const playing = Boolean(bridge && bridge.playing);
    pollTimer = setTimeout(async () => {
      await refresh();
    }, playing ? POLL_PLAYING_MS : POLL_IDLE_MS);
  }

  /* ── playback ─────────────────────────────────────────────────────── */

  async function send(id, text) {
    if (busy) return null;
    const item = announcementById(id);
    if (!item) return null;
    busy = true;
    playError = '';
    paintPanel();
    try {
      const voice = slotFor(item.kind);
      bridge = await cabinPlay({ id, voice, text, output: outputOf(item), volume: settings.volume ?? 0.8 });
      if (outputOf(item) === 'efb') await playOnTablet();
      return bridge;
    } catch (error) {
      playError = messageOf(error);
      paintNotice();
      return null;
    } finally {
      busy = false;
      paintPanel();
      schedule();
    }
  }

  async function playNow(id) {
    const item = announcementById(id);
    if (!item) return;
    if (!audioReady(item)) {
      playError = !bridge
        ? (bridgeError || 'The bridge on the PC is not answering.')
        : (bridge.output && !bridge.output.available && outputOf(item) !== 'efb'
          ? 'This PC reports no audio output device.'
          : 'No voice source is configured on the PC. See Voices.');
      paintNotice();
      return;
    }
    if (!speaks(item)) {
      playError = `No recording of “${item.title}” in that voice. Choose another voice or install its recording.`;
      paintNotice();
      return;
    }
    const said = filled(item);
    if (!said.ready) {
      playError = `“${item.title}” needs the ${said.missing.map(entry => entry.label).join(', ')}. Load a SimBrief plan that states them.`;
      paintNotice();
      return;
    }
    await send(item.id, said.text);
  }

  // Skip stops the announcement that is playing and starts the next one in the
  // list that the PC can speak right now. It never restarts the same one.
  async function skip() {
    const current = bridge && bridge.playing ? bridge.playing.id : '';
    const index = ANNOUNCEMENTS.findIndex(entry => entry.id === current);
    const next = ANNOUNCEMENTS.slice(index + 1).find(entry => {
      const said = filled(entry);
      return audioReady(entry) && speaks(entry) && said.ready;
    });
    await control('stop');
    if (!next) {
      playError = 'There is no next announcement ready to play.';
      paintNotice();
      return;
    }
    await playNow(next.id);
  }

  async function control(action, volume) {
    if (tablet) {
      if (action === 'pause') tablet.audio.pause();
      else if (action === 'resume') void tablet.audio.play();
      else if (action === 'stop') stopTablet();
      else if (action === 'volume') tablet.audio.volume = volume;
    }
    try {
      bridge = await cabinControl({ action, volume });
      bridgeError = '';
    } catch (error) {
      bridgeError = messageOf(error);
    }
    paintPanel();
    paintNotice();
    schedule();
  }

  /* ── automatic announcements ──────────────────────────────────────── */

  async function autoRun(ids) {
    if (autoBusy) return;
    autoBusy = true;
    try {
      for (const id of ids) {
        if (!settings.auto || busy) break;
        if (bridge && bridge.playing) continue;       // never talk over the crew
        if (settings.autoOn[id] === false) continue;
        const item = announcementById(id);
        if (!item) continue;
        if (!audioReady(item)) break;
        const said = filled(item);
        if (!said.ready) {
          playError = `Automatic “${item.title}” was skipped: the ${said.missing.map(entry => entry.label).join(', ')} is not in the plan.`;
          paintNotice();
          continue;
        }
        const state = await send(item.id, said.text);
        if (!state) break;                            // the bridge refused; do not hammer it
      }
    } finally {
      autoBusy = false;
    }
  }

  const unsubscribe = onLive(status => {
    link = (status && status.status) || 'offline';
    paintPanel();
    const snap = status && status.snapshot;
    if (!snap || !snap.telemetry) return;
    const ofp = (currentPlan() || {}).ofp || null;
    context = cabinContext({ ofp, live: snap.telemetry, airlineName: airlineName() });
    const phase = (snap.currentFlight && snap.currentFlight.phase) || snap.phase || '';
    const result = cabinEvents({ snapshot: snap.telemetry, phase, state: triggerState });
    triggerState = result.state;
    if (!settings.auto || !result.ids.length) return;
    void autoRun(result.ids);
  });

  /* ── painting ─────────────────────────────────────────────────────── */

  function reasonFor(item) {
    if (!bridge && bridgeError) return bridgeError;
    if (!bridge) return 'Waiting for the bridge on the PC.';
    if (outputOf(item) !== 'efb' && (!bridge.output || !bridge.output.available)) return 'This PC reports no audio output device.';
    if (!bridge.ready) return 'No voice source is configured on the PC.';
    if (!speaks(item)) return `No recording in the ${item.kind === 'captain' ? 'selected captain' : 'selected cabin crew'} voice for this announcement.`;
    const said = filled(item);
    if (!said.ready) return `Needs the ${said.missing.map(entry => entry.label).join(', ')}.`;
    return outputOf(item) === 'efb' ? 'Play on this tablet' : 'Play on the PC';
  }

  const option = (value, text, current) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(text)}</option>`;
  const voiceName = slot => (VOICE_SLOTS.find(entry => entry.id === slot)?.label || slot).replace(' · ', ', ');

  function row(item) {
    const said = filled(item);
    const available = audioReady(item) && speaks(item) && said.ready && !busy;
    const why = reasonFor(item);
    return `<div class="cab-row">
      <button class="cab-play" type="button" data-play="${esc(item.id)}" aria-label="Play ${esc(item.title)}" title="${esc(why)}" ${available ? '' : 'disabled'}>${PLAY}</button>
      <div><b>${esc(item.title)}</b><span>${esc(said.ready ? said.text : `Needs the ${said.missing.map(entry => entry.label).join(', ')}`)}</span></div>
      <i>${item.kind === 'captain' ? 'Captain' : 'Cabin crew'}</i>
      ${item.auto ? `<label title="Plays by itself when Stratos detects: ${esc(item.auto)}"><input type="checkbox" class="e-switch" data-auto="${esc(item.id)}" ${settings.autoOn[item.id] === false ? '' : 'checked'}><span>Automatic</span></label>` : `<span class="cab-manual" title="${esc(item.autoWhy || '')}">By hand</span>`}
    </div>`;
  }

  function phaseCard() {
    const phase = CABIN_PHASES.find(item => item.id === phaseTab);
    const out = outputForPhase(settings, phase.id);
    return `<section class="e-card"><h3>${esc(phase.name.replace('&', 'and'))}<em>${esc(phase.hint)}</em></h3>
      <div class="flush cab-list">${ANNOUNCEMENTS.filter(item => item.phase === phase.id).map(row).join('')}</div>
      <div class="cab-out"><span id="cab-out-label">Play these through</span><div class="e-seg" role="group" aria-labelledby="cab-out-label">${[['xplane', 'The PC'], ['efb', 'This device']].map(([id, text]) => `<button type="button" data-phase-output="${id}" aria-pressed="${(out === 'efb') === (id === 'efb')}">${text}</button>`).join('')}</div></div></section>`;
  }

  function sourceText() {
    if (!bridge) return 'Not known yet';
    if (bridge.pack && bridge.pack.name && bridge.voices.some(v => v.recorded > 0)) return `Recordings, ${bridge.pack.name}`;
    if (bridge.provider && bridge.provider.configured) return `${bridge.provider.name} neural voice`;
    return 'None on the PC';
  }

  function setupCard() {
    const voices = role => VOICE_SLOTS.filter(v => v.role === role).map(voice => {
      const info = voiceInfo(voice.id);
      const missing = bridge && !(bridge.provider && bridge.provider.configured) && info && info.recorded === 0;
      return option(voice.id, `${voiceName(voice.id)}${missing ? ' (no recording)' : ''}`, settings.voices[role]);
    }).join('');
    return `<section class="e-card"><h3>Voices<span class="e-spacer"></span><span class="e-badge ${audioReady() ? 'good' : 'warn'}">${audioReady() ? 'Ready' : 'Not ready'}</span></h3>
      <div class="e-grid">
        <div class="e-field"><label for="cab-airline">Airline name in the scripts</label><select class="e-select" id="cab-airline"><option value="">From the flight plan</option>${AIRLINE_PROFILES.map(item => option(item.id, item.name, settings.airline)).join('')}</select></div>
        ${settings.airline === 'custom' ? `<div class="e-field"><label for="cab-custom">Name to say</label><input class="e-input" id="cab-custom" value="${esc(settings.customName || '')}" placeholder="Your airline"></div>` : ''}
        <div class="e-field"><label for="cab-captain-voice">Captain</label><select class="e-select" id="cab-captain-voice">${voices('captain')}</select></div>
        <div class="e-field"><label for="cab-crew-voice">Cabin crew</label><select class="e-select" id="cab-crew-voice">${voices('crew')}</select></div>
        <label class="cab-switch"><input type="checkbox" class="e-switch" id="cab-auto" ${settings.auto ? 'checked' : ''}><span>Announce by itself during the flight</span></label>
      </div>
      <dl class="e-kv gap"><dt>Voice source</dt><dd class="text">${esc(sourceText())}</dd><dt>Sound</dt><dd class="text">${esc(bridge?.output?.bus || 'Not known yet')}</dd></dl>
      ${bridge && !bridge.ready ? '<p class="e-hint gap">To get voices, put a licensed voice pack in <code>cabin/voices</code> on the PC, or set <code>STRATOS_TTS_KEY</code> and <code>STRATOS_TTS_REGION</code> before starting Stratos.</p>' : ''}
      <button class="e-btn small gap" type="button" id="cab-defaults">Restore the defaults</button></section>`;
  }

  function panel() {
    const volume = Math.round((settings.volume ?? 0.8) * 100);
    return `<section class="e-card cab-panel"><h3>Cabin address<span class="e-spacer"></span><span class="e-badge" id="cab-link">Offline</span></h3>
      <b id="cab-title">Nothing playing</b><span id="cab-sub"></span>
      <div class="e-bar" role="progressbar" aria-label="Announcement progress"><b id="cab-fill"></b></div><code id="cab-time">0:00 / 0:00</code>
      <div class="cab-keys"><button class="e-btn" type="button" id="cab-pause" disabled>Pause</button><button class="e-btn" type="button" id="cab-skip" disabled>Next</button><button class="e-btn" type="button" id="cab-stop" disabled>Stop</button></div>
      <label class="cab-volume"><span>Volume</span><input id="cab-volume" type="range" min="0" max="100" step="5" value="${volume}"><b id="cab-volume-value">${volume}%</b></label></section>`;
  }

  function notice() {
    const text = playError || bridgeError;
    return text ? `<div class="e-notice warn"><div>${esc(text)}</div>${playError ? `<button class="cx-icon" type="button" id="cab-dismiss" aria-label="Dismiss">${glyph('close')}</button>` : ''}</div>` : '';
  }

  function render() {
    root.innerHTML = `${tabs(CABIN_PHASES.map(phase => [phase.id, phase.name.replace('&', 'and')]), phaseTab, 'Part of the flight')}
      <div class="pg side cab"><div class="stack">${panel()}${setupCard()}</div><div class="stack"><div class="cab-alert-host">${notice()}</div>${phaseCard()}</div></div>`;
    bind();
    paintPanel();
  }

  function paintPanel() {
    const title = root.querySelector('#cab-title');
    if (!title) return;
    const playing = bridge && bridge.playing;
    const item = playing ? announcementById(playing.id) : null;
    title.textContent = busy && !playing ? 'Preparing…' : playing ? (item ? item.title : playing.id) : 'Nothing playing';
    root.querySelector('#cab-sub').textContent = busy && !playing
      ? 'The PC is getting the voice ready.'
      : playing ? `${voiceName(playing.slot)}, ${playing.source === 'pack' ? 'recorded' : 'neural voice'}${playing.paused ? ', paused' : ''}` : 'Press a play key to speak to the cabin.';
    const linkChip = root.querySelector('#cab-link');
    linkChip.textContent = connectionText(link);
    linkChip.className = `e-badge ${link === 'live' ? 'good' : ''}`;
    root.querySelectorAll('.cab-row').forEach(line => line.classList.toggle('is-active', Boolean(playing) && line.firstElementChild.dataset.play === playing.id));
    const duration = playing ? Number(playing.duration) || 0 : 0;
    const position = playing ? Number(playing.position) || 0 : 0;
    root.querySelector('#cab-fill').style.width = `${duration ? Math.min(100, (position / duration) * 100) : 0}%`;
    root.querySelector('#cab-time').textContent = `${clock(position)} / ${clock(duration)}`;
    for (const id of ['pause', 'skip', 'stop']) root.querySelector(`#cab-${id}`).disabled = !playing;
    root.querySelector('#cab-pause').textContent = playing && playing.paused ? 'Resume' : 'Pause';
  }

  function paintNotice() {
    const host = root.querySelector('.cab-alert-host');
    if (!host) {
      if (!playError && !bridgeError) return;
      render();
      return;
    }
    if (host.innerHTML !== notice()) {
      host.innerHTML = notice();
      const dismiss = host.querySelector('#cab-dismiss');
      if (dismiss) dismiss.addEventListener('click', () => { playError = ''; render(); });
    }
  }

  /* ── events ───────────────────────────────────────────────────────── */

  function bind() {
    root.querySelectorAll('[data-play]').forEach(button => {
      button.addEventListener('click', () => { void playNow(button.dataset.play); });
    });

    root.querySelectorAll('[data-auto]').forEach(input => {
      input.addEventListener('change', () => {
        const next = { ...settings.autoOn };
        if (input.checked) delete next[input.dataset.auto];
        else next[input.dataset.auto] = false;
        save({ autoOn: next });
      });
    });

    const airline = root.querySelector('#cab-airline');
    if (airline) airline.addEventListener('change', () => {
      save({ airline: airline.value });
      context = cabinContext({ ofp: (currentPlan() || {}).ofp || null, live: liveSnapshot() && liveSnapshot().telemetry, airlineName: airlineName() });
      render();
    });

    root.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => { phaseTab = button.dataset.tab; render(); }));
    root.querySelectorAll('[data-phase-output]').forEach(button => button.addEventListener('click', () => {
      stopTablet();
      save({ outputs: { ...settings.outputs, [phaseTab]: button.dataset.phaseOutput } });
      render();
    }));

    const custom = root.querySelector('#cab-custom');
    if (custom) custom.addEventListener('change', () => {
      save({ customName: custom.value.trim().slice(0, 60) });
      context = cabinContext({ ofp: (currentPlan() || {}).ofp || null, live: liveSnapshot() && liveSnapshot().telemetry, airlineName: airlineName() });
      render();
    });

    const captain = root.querySelector('#cab-captain-voice');
    if (captain) captain.addEventListener('change', () => { save({ voices: { ...settings.voices, captain: captain.value } }); render(); });
    const crew = root.querySelector('#cab-crew-voice');
    if (crew) crew.addEventListener('change', () => { save({ voices: { ...settings.voices, crew: crew.value } }); render(); });

    const auto = root.querySelector('#cab-auto');
    if (auto) auto.addEventListener('change', () => { save({ auto: auto.checked }); render(); });

    const defaults = root.querySelector('#cab-defaults');
    if (defaults) defaults.addEventListener('click', () => {
      settings = saveCabinSettings({ ...DEFAULT_CABIN_SETTINGS, voices: { ...DEFAULT_CABIN_SETTINGS.voices }, autoOn: {} });
      void control('volume', DEFAULT_CABIN_SETTINGS.volume);
      render();
    });

    const volume = root.querySelector('#cab-volume');
    if (volume) {
      const label = root.querySelector('#cab-volume-value');
      volume.addEventListener('input', () => { if (label) label.textContent = `${volume.value}%`; });
      volume.addEventListener('change', () => {
        const value = Number(volume.value) / 100;
        save({ volume: value });
        void control('volume', value);
      });
    }

    const pause = root.querySelector('#cab-pause');
    if (pause) pause.addEventListener('click', () => {
      const paused = Boolean(bridge && bridge.playing && bridge.playing.paused);
      void control(paused ? 'resume' : 'pause');
    });
    const stop = root.querySelector('#cab-stop');
    if (stop) stop.addEventListener('click', () => { void control('stop'); });
    const skipButton = root.querySelector('#cab-skip');
    if (skipButton) skipButton.addEventListener('click', () => { void skip(); });
    const dismiss = root.querySelector('#cab-dismiss');
    if (dismiss) dismiss.addEventListener('click', () => { playError = ''; render(); });
  }

  /* ── lifecycle ────────────────────────────────────────────────────── */

  const onVisibility = () => {
    if (document.hidden) clearTimeout(pollTimer);
    else { void refresh(); }
  };
  document.addEventListener('visibilitychange', onVisibility);

  render();
  await refresh();

  return {
    destroy() {
      destroyed = true;
      clearTimeout(pollTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      // The ride-along page does not own the PC's speakers: leave nothing behind.
    },
  };
}
