/* A pilot report (PIREP) for a logged flight, in the fields virtual airline
 * sites ask for when a pilot files one by hand (phpVMS, vAMSYS, VAM…).
 * shortcut: copy-and-paste only; sending straight to a VA's API needs a VA account to test against. */

const utc = ms => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '—');
const hm = ms => {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const min = Math.round(ms / 60000);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
};

export function pirepText(f = {}) {
  const landing = f.landing && f.landing.vsFpm != null ? f.landing : null;
  const vs = landing ? landing.vsFpm : (Number.isFinite(f.landingVS) ? Math.round(f.landingVS) : null);
  const lines = [
    ['Flight', f.callsign || '—'],
    ['Departure', f.depAirport || '—'],
    ['Arrival', f.arrAirport || '—'],
    ['Aircraft', f.aircraft || '—'],
    ['Registration', f.registration || '—'],
    ['Block off', utc(f.startTime)],
    ['Takeoff', utc(f.takeoffTime)],
    ['Landing', utc(f.landingTime)],
    ['Block on', utc(f.endTime)],
    ['Flight time', hm(f.landingTime - f.takeoffTime)],
    ['Block time', hm(f.endTime - f.startTime)],
    ['Distance', Number.isFinite(f.distanceNm) ? `${Math.round(f.distanceNm)} nm` : '—'],
    ['Cruise', f.maxAlt ? `FL${String(Math.round(f.maxAlt / 100)).padStart(3, '0')}` : '—'],
    ['Landing rate', vs === null ? '—' : `${vs} fpm`],
    ['Landing runway', landing && landing.runway ? landing.runway.id : '—'],
    ['Simulator', f.sim || '—'],
  ];
  return `PIREP\n${lines.map(([k, v]) => `${k}: ${v}`).join('\n')}\nLogged with Stratos`;
}
