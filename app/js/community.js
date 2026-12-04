/* Community features that need no server of their own:
 *   - flight share links: the route and stats packed into the URL fragment, so a
 *     link opens anywhere with nothing uploaded (the fragment never reaches a server);
 *   - posting finished flights to a Discord channel through a webhook the pilot
 *     pastes in (kept in this browser only);
 *   - the opt-in monthly leaderboard served by the account API.
 */

const WEBHOOK_KEY = 'stratos.community.discordWebhook';
const POSTED_KEY = 'stratos.community.discordPosted';
const SHARE_POINTS = 160;

const ms = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const fpm = f => { const v = f && f.landing && f.landing.vsFpm != null ? f.landing.vsFpm : f && f.landingVS; return v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)); };

/** The compact, shareable form of a logged flight. */
export function shareData(f) {
  const track = Array.isArray(f.track) ? f.track.filter(p => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lon)) : [];
  const step = Math.max(1, Math.ceil(track.length / SHARE_POINTS));
  const pts = track.filter((_, i) => i % step === 0 || i === track.length - 1).map(p => [Math.round(p.lat * 1e3) / 1e3, Math.round(p.lon * 1e3) / 1e3, Math.round((+p.alt || 0) / 100)]);
  const to = ms(f.takeoffTime), la = ms(f.landingTime);
  return {
    v: 1, d: f.depAirport || '', a: f.arrAirport || '', t: f.aircraft || '', r: f.registration || '', c: f.callsign || '',
    s: ms(f.startTime) || to, du: to && la > to ? Math.round((la - to) / 1000) : 0, nm: Math.round(+f.distanceNm || 0),
    vs: fpm(f), mx: Math.round((+f.maxAlt || 0) / 100), p: pts,
  };
}

const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }

export async function encodeShare(data) { return b64u(await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('deflate-raw'))); }
export async function decodeShare(token) {
  const data = JSON.parse(new TextDecoder().decode(await pipe(unb64u(token), new DecompressionStream('deflate-raw'))));
  if (!data || data.v !== 1 || !Array.isArray(data.p)) throw new Error('Not a Stratos flight link.');
  return data;
}

/** A link that opens the flight on the public share page. */
export async function flightShareUrl(f, origin = location.origin) {
  return `${origin}/app/share.html#${await encodeShare(shareData(f))}`;
}

/* ── Discord ── */
export const discordWebhook = () => { try { return localStorage.getItem(WEBHOOK_KEY) || ''; } catch (_) { return ''; } };
export function setDiscordWebhook(url) {
  const clean = String(url || '').trim();
  if (clean && !/^https:\/\/(ptb\.|canary\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(clean)) throw new Error('That is not a Discord webhook link.');
  try { clean ? localStorage.setItem(WEBHOOK_KEY, clean) : localStorage.removeItem(WEBHOOK_KEY); } catch (_) { /* private mode */ }
}

const hm = sec => `${Math.floor(sec / 3600)}:${String(Math.round(sec % 3600 / 60)).padStart(2, '0')}`;
/** The Discord message for a finished flight. */
export function discordMessage(f, link) {
  const d = shareData(f), vs = d.vs;
  const grade = vs == null ? '' : vs >= -120 ? ' · butter' : vs >= -300 ? '' : ' · firm';
  return {
    username: 'Stratos',
    embeds: [{
      title: `${d.c ? d.c + ' · ' : ''}${d.d || '?'} → ${d.a || '?'}`,
      url: link || undefined,
      color: 0x4c9bff,
      fields: [
        { name: 'Aircraft', value: [d.t, d.r].filter(Boolean).join(' · ') || '—', inline: true },
        { name: 'Flight time', value: d.du ? hm(d.du) : '—', inline: true },
        { name: 'Distance', value: d.nm ? `${d.nm} nm` : '—', inline: true },
        { name: 'Landing', value: vs == null ? '—' : `${vs} fpm${grade}`, inline: true },
      ],
      footer: { text: 'Logged with Stratos' },
      timestamp: new Date(d.s || Date.now()).toISOString(),
    }],
  };
}

/** Posts each finished flight to the pilot's Discord webhook once. Returns true when it posted. */
export async function postFlightToDiscord(f, { fetchImpl = fetch } = {}) {
  const hook = discordWebhook();
  if (!hook || !f || !f.id || !ms(f.landingTime) || f.incomplete) return false;
  let posted = [];
  try { posted = JSON.parse(localStorage.getItem(POSTED_KEY) || '[]'); } catch (_) { /* ignore */ }
  if (posted.includes(f.id)) return false;
  let link = '';
  try { link = await flightShareUrl(f); } catch (_) { /* the post still goes without a link */ }
  const r = await fetchImpl(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(discordMessage(f, link.length < 2000 ? link : '')) });
  if (!r.ok) return false;
  posted = [...posted.slice(-200), f.id];
  try { localStorage.setItem(POSTED_KEY, JSON.stringify(posted)); } catch (_) { /* ignore */ }
  return true;
}
