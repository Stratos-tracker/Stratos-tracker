/* EFB App Store · the catalogue.
 *
 * Optional apps a pilot adds to the EFB. An installed app appears on the home
 * screen and in the rail; removing it takes it away again. Installing is a flag
 * on this device: every app's code ships with Stratos, nothing is downloaded.
 */

export const INSTALLED_KEY = 'stratos.efb.installed';
export const APPS_CHANGED = 'stratos:apps-changed';

const W = 'stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"';

/* Each app: tile gradient, a white glyph on a 24-unit grid, store copy. */
export const STORE_APPS = [
  {
    id: 'descent', name: 'Descent Planner', subtitle: 'Top of descent and a live profile', category: 'Flying',
    tint: ['#5e5ce6', '#2b1f9e'],
    glyph: `<path d="M3.5 6.5h6l9.5 9.5h1.5" ${W}/><path d="M17.2 13.2v3.6h3.6" ${W}/><circle cx="9.5" cy="6.5" r="1.4" fill="#fff"/>`,
    headline: 'Never be high on the approach again',
    description: 'Works out your top of descent from your cruise level, the altitude you need to reach and your groundspeed, with the 3-to-1 rule pilots use every day. While you fly it compares your altitude with the ideal path and tells you whether you are on profile, high or low — and the descent rate that fixes it.',
    features: ['Top of descent in miles and minutes', 'Live on-profile, high or low', 'Target vertical speed for your groundspeed'],
  },
  {
    id: 'holding', name: 'Holding Calculator', subtitle: 'Entries, wind and timing', category: 'Flying',
    tint: ['#ff9f0a', '#c2410c'],
    glyph: `<path d="M8 8h8a4 4 0 0 1 0 8H8a4 4 0 0 1 0-8z" ${W}/><path d="M12 3.5v4.5" ${W}/><path d="m10.4 6.4 1.6 1.6 1.6-1.6" ${W}/>`,
    headline: 'Fly any hold, first time',
    description: 'Give it the inbound course, the turn direction and your heading and it shows the entry — direct, teardrop or parallel — drawn to scale. Add the wind to get the outbound heading with triple drift and the outbound time that makes a one-minute inbound leg.',
    features: ['Direct, teardrop or parallel, drawn', 'Wind-corrected outbound heading', 'Outbound timing for a 1-minute inbound'],
  },
  {
    id: 'crosswind', name: 'Crosswind', subtitle: 'Runway wind components from the METAR', category: 'Flying',
    tint: ['#32ade6', '#0369a1'],
    glyph: `<path d="M10.5 3.5v17" ${W}/><path d="M3.5 9h8.5a2.2 2.2 0 1 0-2.2-2.2" ${W}/><path d="M3.5 13h12.5a2.4 2.4 0 1 1-2.4 2.4" ${W}/>`,
    headline: 'Pick the right runway in one look',
    description: 'Loads the latest METAR for any airport and works out the headwind, tailwind and crosswind for every runway, gusts included. Runways over your crosswind limit are flagged, and the best runway for the wind is marked.',
    features: ['Every runway, head and crosswind', 'Gusts and your own crosswind limit', 'Manual wind for what-if checks'],
  },
  {
    id: 'converter', name: 'Converter', subtitle: 'kg, lb, hPa, inHg, °C, ft and more', category: 'Utilities',
    tint: ['#8e8e93', '#3a3a3c'],
    glyph: `<path d="M5 8.5h12.5" ${W}/><path d="m14.5 5.5 3 3-3 3" ${W}/><path d="M19 15.5H6.5" ${W}/><path d="m9.5 12.5-3 3 3 3" ${W}/>`,
    headline: 'Every unit a pilot meets',
    description: 'Weight, pressure, temperature, altitude, distance, speed, fuel volume and fuel weight by density — two fields per pair that update as you type, so a QNH in hectopascals or a fuel load in pounds is never more than a tap away.',
    features: ['Weight, pressure, temperature, altitude', 'Distance, speed and fuel volume', 'Fuel litres to kg by density'],
  },
  {
    id: 'chrono', name: 'Chrono', subtitle: 'Stopwatch, timers and world clock', category: 'Utilities',
    tint: ['#ff453a', '#a3121a'],
    glyph: `<circle cx="12" cy="13" r="7" ${W}/><path d="M12 13V9.2" ${W}/><path d="M10 3.5h4" ${W}/><path d="m17.5 6.5 1.4-1.4" ${W}/>`,
    headline: 'Time every leg',
    description: 'A big cockpit stopwatch with laps, countdown timers for approach and holding legs, and UTC beside local time. Simple, glanceable, and always running in the background.',
    features: ['Stopwatch with laps', 'Approach and holding countdowns', 'UTC and local clocks'],
  },
  {
    id: 'vatsim', name: 'VATSIM Live', subtitle: 'Online ATC, frequencies and ATIS', category: 'Online',
    tint: ['#30d158', '#0f6b2c'],
    glyph: `<path d="M12 12v8" ${W}/><circle cx="12" cy="10" r="1.6" fill="#fff"/><path d="M8.2 6.4a5.4 5.4 0 0 0 0 7.2M15.8 6.4a5.4 5.4 0 0 1 0 7.2" ${W}/><path d="M5.6 3.8a9 9 0 0 0 0 12.4M18.4 3.8a9 9 0 0 1 0 12.4" ${W}/>`,
    headline: 'Who is online on your route',
    description: 'Shows every VATSIM controller online at your departure, arrival and alternate — delivery, ground, tower, approach — with their frequencies and the ATIS text, refreshed every 15 seconds from the public VATSIM feed. Search any other airport too.',
    features: ['Controllers at your airports', 'Frequencies and ATIS text', 'Live, refreshed every 15 s'],
  },
  {
    id: 'phraseology', name: 'ATC Phraseology', subtitle: 'Standard calls for every phase', category: 'Online',
    tint: ['#0a84ff', '#1e3a8a'],
    glyph: `<path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H10l-4 3.5v-3.5h.5a2 2 0 0 1-2-2z" ${W}/><path d="M8 9h8M8 12h5" ${W}/>`,
    headline: 'Sound like a pro on frequency',
    description: 'Standard radio calls from clearance delivery to taxi-in, filled in with your callsign, airports, runways, SID and STAR from your flight plan. Each step shows what you say and what ATC is likely to say back, with numbers written the way they are spoken.',
    features: ['Clearance to taxi-in, step by step', 'Filled in from your flight plan', 'Pilot and ATC side by side'],
  },
  {
    id: 'landings', name: 'Landing Analyzer', subtitle: 'Grade every touchdown', category: 'Learning',
    tint: ['#ffd60a', '#b45309'],
    glyph: `<path d="M3.5 18.5h17" ${W}/><path d="M4 9.5c3.5 0 6.5 1.6 9.5 5.2" ${W}/><path d="m11.2 14.8 2.6.4.3-2.6" ${W}/>`,
    headline: 'How smooth was that?',
    description: 'Every landing in your logbook, graded from butter to hard by its touchdown rate. See your average, your best ten, your trend over the last flights and how each aircraft type treats you.',
    features: ['Grades from butter to hard', 'Personal best-ten leaderboard', 'Trend and per-aircraft averages'],
  },
  {
    id: 'quiz', name: 'Flight School', subtitle: 'Daily aviation quiz', category: 'Learning',
    tint: ['#bf5af2', '#6b21a8'],
    glyph: `<path d="M3 9.5 12 5l9 4.5-9 4.5z" ${W}/><path d="M7 11.5v4c1.6 1.4 3.2 2 5 2s3.4-.6 5-2v-4" ${W}/><path d="M21 9.5v5" ${W}/>`,
    headline: 'Ten questions a day',
    description: 'METAR decoding, airspace, chart symbols, radio phraseology and aircraft knowledge in quick daily rounds of ten. Every answer explains itself, and your streak and best score are kept on this device.',
    features: ['METARs, airspace, charts, radio', 'An explanation for every answer', 'Daily streak and best score'],
  },
  {
    id: 'career', name: 'Career Mode', subtitle: 'Fly for an airline, earn your rank', category: 'Learning',
    tint: ['#1c1c1e', '#000000'],
    glyph: `<rect x="4" y="7.5" width="16" height="11" rx="2" ${W}/><path d="M9 7.5V5.8A1.3 1.3 0 0 1 10.3 4.5h3.4A1.3 1.3 0 0 1 15 5.8v1.7" ${W}/><path d="M4 12.5h16" ${W}/>`,
    headline: 'Your airline career starts here',
    description: 'Join an airline, choose your aircraft and get assigned real routes from its hub that suit the type. Your logged hours build your rank from First Officer to Captain and beyond, and every assignment opens in SimBrief ready to dispatch.',
    features: ['Airline, hub and type rating', 'Assignments that suit the aircraft', 'Ranks from your logged hours'],
  },
  {
    id: 'aircraftref', name: 'Aircraft Reference', subtitle: 'Limits and speeds, A320 to 777', category: 'Reference',
    tint: ['#64d2ff', '#0e7490'],
    glyph: `<path d="M12 3.5c.7 0 1.1.8 1.1 1.8v4.6l6.4 3.8v1.8l-6.4-2v4.1l2 1.5v1.6L12 19.8l-3.1.9v-1.6l2-1.5v-4.1l-6.4 2v-1.8l6.4-3.8V5.3c0-1 .4-1.8 1.1-1.8z" fill="#fff"/>`,
    headline: 'The numbers, without the manual',
    description: 'Weights, speed limits, flap and gear speeds and altitude limits for the A320 family, 737, 777, A330, A340 and A350 on one card each. Simulator planning figures, gathered in one place.',
    features: ['MTOW, MLW, MZFW and fuel', 'VMO/MMO, flap and gear speeds', 'A320 family, 737, 777, A330, A340, A350'],
  },
  {
    id: 'briefcard', name: 'Airport Brief', subtitle: 'One card per airport', category: 'Reference',
    tint: ['#ff375f', '#9f1239'],
    glyph: `<rect x="5" y="3.5" width="14" height="17" rx="2.2" ${W}/><path d="M8.5 8h7M8.5 11.5h7M8.5 15h4" ${W}/>`,
    headline: 'Everything about an airport, on one card',
    description: 'Elevation, runways with their lengths, frequencies, the current weather in plain language and the wind on each runway — the briefing card you want before you start the descent.',
    features: ['Runways, lengths and headings', 'Frequencies and current weather', 'Best runway for the wind'],
  },
];

export const CATEGORIES = ['Flying', 'Online', 'Learning', 'Reference', 'Utilities'];

/** The App Store's own tile: the blue "A" made of three strokes. */
export const STORE_GLYPH = `<path d="M8.6 17.6 13.6 8.8" ${W}/><path d="M15.4 17.6 10.4 8.8" ${W}/><path d="M6.2 14.6h11.6" ${W}/>`;
export const STORE_TINT = ['#1ea1ff', '#0a5bd8'];

export function installedIds(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage.getItem(INSTALLED_KEY) || '[]');
    return new Set(Array.isArray(list) ? list.filter(id => STORE_APPS.some(app => app.id === id)) : []);
  } catch (_) { return new Set(); }
}

function announce() {
  try { globalThis.dispatchEvent(new CustomEvent(APPS_CHANGED)); } catch (_) { /* no window in tests */ }
}

export function install(id, storage = globalThis.localStorage) {
  const set = installedIds(storage);
  set.add(id);
  try { storage.setItem(INSTALLED_KEY, JSON.stringify([...set])); } catch (_) { /* private mode */ }
  announce();
}

export function uninstall(id, storage = globalThis.localStorage) {
  const set = installedIds(storage);
  set.delete(id);
  try { storage.setItem(INSTALLED_KEY, JSON.stringify([...set])); } catch (_) { /* private mode */ }
  announce();
}

export function storeApp(id) {
  return STORE_APPS.find(app => app.id === id) || null;
}

/** The app's icon as a rounded gradient tile. */
export function storeIcon(app, size = 64) {
  const [a, b] = app ? app.tint : STORE_TINT;
  const glyph = app ? app.glyph : STORE_GLYPH;
  const r = Math.round(size * 0.225);
  return `<span class="as-icon" style="width:${size}px;height:${size}px;border-radius:${r}px;background:linear-gradient(160deg,color-mix(in srgb,${a} 58%,#2a2d33),color-mix(in srgb,${b} 42%,#0c0e12))"><svg viewBox="0 0 24 24" width="${Math.round(size * 0.62)}" height="${Math.round(size * 0.62)}" aria-hidden="true">${glyph}</svg></span>`;
}
