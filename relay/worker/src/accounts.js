/**
 * Stratos account API.
 *
 * This lives in the same Worker as the existing phone relay, so the project
 * keeps one backend, one deployment and one origin for the app and the bridge.
 * It adds accounts on D1 and a per-user live room on Durable Objects; the relay
 * routes above it (`/api/pair`, `/api/ingest`, `/api/state`, …) are untouched.
 *
 * Session model
 *   A sign-in mints a 32-byte opaque token. The browser keeps it and sends it as
 *   `Authorization: Bearer`. Only its SHA-256 digest is stored, so the database
 *   cannot be replayed as a login. A bearer token is used rather than a cookie
 *   because the site runs on its own domain and the API on workers.dev: Safari
 *   blocks third-party cookies outright, so a cookie would silently fail on the
 *   exact device this feature is for. Sessions slide for 30 days and are listed
 *   and revocable from Settings.
 *
 * Isolation
 *   Every query is scoped by the authenticated user id. Flight rows use the
 *   composite key (user_id, id) so a client-chosen id cannot reach another
 *   account's row.
 */

import { earlySupporter, isStratosSubscription, priceFor, proUntilFor, stripe, verifyStripeSignature } from './billing.js';
import { publicLiveRow } from './live.js';
import { authorizeUrl, exchangeCode, providerName, readyProviders, usernameBase } from './oauth.js';
import {
  ApiError,
  SESSION_TTL_MS,
  SESSION_SHORT_TTL_MS,
  hashPassword,
  verifyPassword,
  randomToken,
  sha256,
  newId,
  normalizeEmail,
  normalizeUsername,
  validateEmail,
  validateUsername,
  validatePassword,
  sessionLabel,
} from './auth.js';

const MAX_BODY = 64 * 1024;
const MAX_SYNC_BODY = 3 * 1024 * 1024;
const MAX_PREFS_BYTES = 24 * 1024;
const MAX_AVATAR_CHARS = 420 * 1024;
const MAX_FLIGHTS = 1000;
const MAX_FLIGHT_TEXT = 110 * 1024;
const VERIFY_TTL_MS = 48 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const TICKET_TTL_MS = 90 * 1000;
const HANDOFF_TTL_MS = 90 * 1000;
const MAX_FAILED = 8;
const LOCK_MS = 15 * 60 * 1000;

export function json(status, payload, cors = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function requireDb(env) {
  if (!env || !env.DB) {
    throw new ApiError(503, 'Accounts are not set up on this relay yet. Create the D1 database, apply relay/worker/schema.sql, and deploy.');
  }
  return env.DB;
}

async function readJson(request, limit = MAX_BODY) {
  const text = await request.text();
  if (text.length > limit) throw new ApiError(413, 'That request is too large.');
  if (!text.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    throw new ApiError(400, 'That request was not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError(400, 'Expected a JSON object.');
  }
  return parsed;
}

function safeParse(value, fallback) {
  try {
    const parsed = JSON.parse(value);
    return parsed == null ? fallback : parsed;
  } catch (_) {
    return fallback;
  }
}

function userView(row, env) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    name: row.name || '',
    avatar: row.avatar || '',
    emailVerified: Boolean(row.email_verified_at),
    createdAt: row.created_at,
    prefs: safeParse(row.prefs, {}),
    pro: Number(row.pro_until) > Date.now(),
    proUntil: Number(row.pro_until) || 0,
    earlySupporter: earlySupporter(env, row),
  };
}

const USER_COLUMNS = 'u.id, u.email, u.username, u.name, u.avatar, u.prefs, u.email_verified_at, u.created_at, u.pro_until, u.stripe_customer';

export async function authenticate(request, env) {
  const db = requireDb(env);
  const header = String(request.headers.get('authorization') || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || token.length < 20 || token.length > 200) {
    throw new ApiError(401, 'Sign in to continue.');
  }
  const row = await db.prepare(
    `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, s.created_at AS session_created_at, ${USER_COLUMNS}
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
  ).bind(await sha256(token)).first();
  if (!row) throw new ApiError(401, 'Your session has ended. Sign in again.');
  const now = Date.now();
  if (Number(row.expires_at) < now) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').bind(row.session_id).run();
    throw new ApiError(401, 'Your session has expired. Sign in again.');
  }
  // Slide the window at most twice an hour on a busy account.
  if (now - Number(row.last_seen_at) > 30 * 60 * 1000) {
    // Slide by the lifetime this session was created with, so a short
    // "not remembered" session is never silently promoted to a month.
    const lifetime = Math.max(SESSION_SHORT_TTL_MS, Number(row.expires_at) - Number(row.session_created_at));
    await db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?')
      .bind(now, now + lifetime, row.session_id).run();
  }
  return { user: row, sessionId: row.session_id, token };
}

async function createSession(env, userId, request, now = Date.now(), lifetime = SESSION_TTL_MS) {
  const token = randomToken(32);
  const userAgent = String(request.headers.get('user-agent') || '').slice(0, 200);
  await requireDb(env).prepare(
    `INSERT INTO sessions (id, user_id, token_hash, label, user_agent, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(newId(), userId, await sha256(token), sessionLabel(userAgent), userAgent, now, now, now + lifetime).run();
  return token;
}

async function issueEmailToken(env, userId, purpose, ttlMs) {
  const token = randomToken(32);
  const now = Date.now();
  await requireDb(env).prepare(
    'INSERT INTO email_tokens (token_hash, user_id, purpose, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, ?, NULL)',
  ).bind(await sha256(token), userId, purpose, now, now + ttlMs).run();
  return token;
}

const OAUTH_TTL_MS = 10 * 60 * 1000;

/** Only a page of this site, never another origin, after a social sign-in. */
function safeAppPath(value) {
  const next = String(value || '');
  return /^[A-Za-z0-9_-]+\.html(\?[^#]*)?$/.test(next) ? next : 'index.html';
}

/** The redirect URI registered with each provider: the site forwards it to this Worker. */
function oauthRedirect(env, provider) {
  return `${String(env.OAUTH_REDIRECT_BASE || appBase(env)).replace(/\/+$/, '')}/api/auth/oauth/callback/${provider}`;
}

/**
 * The provider sends the browser back here. On success the browser goes to the
 * sign-in page with a single-use hand-off code in the fragment, which the page
 * exchanges for a session (the same path the PC bridge page uses).
 */
async function oauthCallback(request, env, url, provider) {
  const db = requireDb(env);
  let toApp = false;
  const page = (name, hash) => Response.redirect(`${toApp ? 'stratosapp://open' : appBase(env)}/app/${name}#${new URLSearchParams(hash)}`, 302);
  const form = request.method === 'POST' ? await request.formData().catch(() => null) : null;
  const param = key => (form ? form.get(key) : url.searchParams.get(key)) || '';
  const name = providerName(provider);

  const state = String(param('state'));
  const row = state ? await db.prepare('SELECT * FROM oauth_states WHERE state_hash = ?').bind(await sha256(state)).first() : null;
  if (row) await db.prepare('DELETE FROM oauth_states WHERE state_hash = ?').bind(row.state_hash).run();
  if (!row || row.provider !== provider || Number(row.expires_at) < Date.now()) {
    return page('login.html', { oauth_error: 'That sign-in expired. Try again.' });
  }
  const intent = safeParse(row.intent, {});
  // The iPhone app signs in through the system browser sheet: the result goes back into the app.
  toApp = Boolean(intent.app);
  const back = intent.signup ? 'signup.html' : 'login.html';
  if (param('error') || !param('code')) {
    return page(back, { oauth_error: `${name} sign-in was cancelled.` });
  }

  let who;
  try {
    who = await exchangeCode(provider, env, {
      code: String(param('code')), redirectUri: oauthRedirect(env, provider), nonce: row.nonce, appleUser: param('user'),
    });
  } catch (error) {
    return page(back, { oauth_error: error.message || `${name} sign-in failed.` });
  }

  const now = Date.now();
  let userId = (await db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?')
    .bind(provider, who.subject).first())?.user_id;
  const emailNorm = who.email ? normalizeEmail(who.email) : '';
  if (!userId && who.emailVerified && emailNorm) {
    // A verified address that already has an account signs in to that account.
    const owner = await db.prepare('SELECT id, email_verified_at FROM users WHERE email_norm = ?').bind(emailNorm).first();
    userId = owner?.id;
    if (owner && !owner.email_verified_at) {
      // Nobody ever proved they own this address, so whoever set the password may not be its owner:
      // the provider has now proved it, so that password and its sessions stop working.
      await db.batch([
        db.prepare("UPDATE users SET password_hash = '', password_salt = '', email_verified_at = ?, updated_at = ? WHERE id = ?").bind(now, now, owner.id),
        db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(owner.id),
      ]);
    }
  }
  if (!userId) {
    if (!intent.signup || !intent.terms) {
      return page('signup.html', { oauth_error: `No Stratos account uses that ${name} login yet. Accept the terms below, then continue with ${name} to create one.` });
    }
    if (!who.emailVerified || !emailNorm || validateEmail(who.email)) {
      return page('signup.html', { oauth_error: `${name} did not share a confirmed email address. Sign up with your email instead.` });
    }
    const base = usernameBase(who.name, who.email);
    let username = base;
    for (let i = 0; i < 6; i += 1) {
      if (!(await db.prepare('SELECT id FROM users WHERE username_norm = ?').bind(normalizeUsername(username)).first())) break;
      username = `${base}${Math.floor(100 + Math.random() * 9900)}`;
    }
    userId = newId();
    await db.prepare(
      `INSERT INTO users (id, email, email_norm, username, username_norm, name, password_hash, password_salt,
                          iterations, avatar, prefs, email_verified_at, terms_at, failed_attempts, locked_until,
                          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '', '', 0, NULL, ?, ?, ?, 0, 0, ?, ?)`,
    ).bind(userId, String(who.email).trim(), emailNorm, username, normalizeUsername(username),
      text(who.name, 80) || username, JSON.stringify({ publicLive: intent.share ? 1 : 0 }), now, now, now, now).run();
  }
  await db.prepare(
    'INSERT INTO identities (provider, subject, user_id, email, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(provider, subject) DO NOTHING',
  ).bind(provider, who.subject, userId, String(who.email || ''), now).run();
  const code = await issueEmailToken(env, userId, 'handoff', HANDOFF_TTL_MS);
  return page('login.html', { oauth: code, remember: intent.remember ? '1' : '0', next: intent.next || 'index.html' });
}

function appBase(env) {
  return String(env.APP_BASE_URL || 'https://www.stratos-tracker.com').replace(/\/+$/, '');
}

/** Only a relay serving a local dev site may hand back an email link it could not send. */
function devLinks(env) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(appBase(env));
}

/**
 * One email helper for both messages. A provider is optional: without
 * EMAIL_API_KEY the link is returned to the caller in development so the flow
 * can be completed and tested, and nothing is silently pretended to have been
 * sent. With a key, it posts Resend's HTTP API (or EMAIL_API_URL for any
 * provider that accepts {from,to,subject,text}).
 */
async function sendMail(env, { to, subject, text }) {
  const key = String(env.EMAIL_API_KEY || '').trim();
  if (!key) return { sent: false, reason: 'not-configured' };
  const from = String(env.EMAIL_FROM || 'Stratos <accounts@stratos-tracker.com>');
  const endpoint = String(env.EMAIL_API_URL || 'https://api.resend.com/emails');
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
    });
    if (!response.ok) {
      console.error('email provider refused the message', response.status, (await response.text()).slice(0, 300));
      return { sent: false, reason: 'provider-error' };
    }
    return { sent: true };
  } catch (error) {
    console.error('email provider could not be reached', error && error.message);
    return { sent: false, reason: 'network' };
  }
}

function verificationMail(base, token) {
  const link = `${base}/app/verify.html?token=${encodeURIComponent(token)}`;
  return {
    link,
    subject: 'Confirm your Stratos account',
    text: `Welcome to Stratos.\n\nConfirm your email address to finish setting up your account:\n\n${link}\n\nThe link expires in 48 hours. If you did not create a Stratos account, ignore this message.`,
  };
}

function resetMail(base, token) {
  const link = `${base}/app/reset.html?token=${encodeURIComponent(token)}`;
  return {
    link,
    subject: 'Reset your Stratos password',
    text: `Someone asked to reset the password for this Stratos account.\n\nChoose a new password here:\n\n${link}\n\nThe link expires in one hour and works once. If this was not you, no action is needed and your password is unchanged.`,
  };
}

function ms(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
}

function seconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 10) / 10;
}

function text(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

/** A logbook record from the app, reduced to the columns the dashboard reads. */
function compactFlight(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = text(raw.id, 64);
  if (!id || /[^\w.:@+-]/.test(id)) return null;
  const data = JSON.stringify(raw);
  if (data.length > MAX_FLIGHT_TEXT) return null;
  // The logbook records a takeoff and a landing time; the dashboard sums from
  // those first, and only falls back to the wider session window.
  const takeoff = ms(raw.takeoffTime);
  const landing = ms(raw.landingTime);
  const started = takeoff || ms(raw.startTime ?? raw.startedAt ?? raw.start ?? raw.start_time ?? raw.date);
  const ended = landing || ms(raw.endTime ?? raw.endedAt ?? raw.end);
  const flown = takeoff > 0 && landing > takeoff ? Math.round((landing - takeoff) / 1000) : 0;
  return {
    id,
    callsign: text(raw.callsign, 16).toUpperCase(),
    dep: text(raw.depAirport ?? raw.dep ?? raw.from ?? raw.origin, 8).toUpperCase(),
    arr: text(raw.arrAirport ?? raw.arr ?? raw.to ?? raw.destination, 8).toUpperCase(),
    aircraft: text(raw.aircraftType ?? raw.aircraft ?? raw.type ?? raw.aircraftName, 60),
    icao: text(raw.icao ?? raw.aircraftIcao ?? raw.typeCode, 8).toUpperCase(),
    registration: text(raw.registration ?? raw.reg ?? raw.tail, 16).toUpperCase(),
    started,
    ended,
    duration: flown || seconds(raw.durationSec ?? raw.durationSeconds ?? raw.duration ?? raw.blockSeconds ?? raw.hours * 3600),
    distance: seconds(raw.distanceNm ?? raw.distance ?? raw.nm),
    data,
  };
}

function liveStub(env, userId) {
  if (!env || !env.LIVE) {
    throw new ApiError(503, 'Live sync is not set up on this relay yet.');
  }
  return env.LIVE.get(env.LIVE.idFromName(`user:${userId}`));
}

async function liveSnapshot(env, userId) {
  try {
    const response = await liveStub(env, userId).fetch(new Request('https://live.internal/snapshot'));
    if (!response.ok) return { ok: false, live: false, stale: true, snapshot: null };
    return await response.json();
  } catch (_) {
    return { ok: false, live: false, stale: true, snapshot: null };
  }
}

/**
 * The router. Returns null for a path it does not own, so the Worker can pass
 * that request to the existing relay Durable Object unchanged.
 */
/** The UTC millisecond range of a YYYY-MM month (the current month when empty), or null if malformed. */
export function monthRange(value, now = Date.now()) {
  const d = new Date(now), m = /^(\d{4})-(\d{2})$/.exec(value || `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  return { month: `${m[1]}-${m[2]}`, from: Date.UTC(+m[1], +m[2] - 1, 1), to: Date.UTC(+m[1], +m[2], 1) };
}

/** Top-10 tables from per-pilot rows: most hours, most flights, smoothest landing (closest to 0 fpm). */
export function leaderboardTables(rows, top = 10) {
  const list = rows.map(r => ({ pilot: String(r.pilot || ''), flights: Number(r.flights) || 0, hours: Math.round((Number(r.secs) || 0) / 360) / 10, nm: Math.round(Number(r.nm) || 0), bestVs: r.best_vs == null ? null : Math.round(Number(r.best_vs)) }));
  return {
    hours: [...list].sort((a, b) => b.hours - a.hours).slice(0, top),
    flights: [...list].sort((a, b) => b.flights - a.flights || b.hours - a.hours).slice(0, top),
    smoothest: list.filter(x => x.bestVs != null).sort((a, b) => b.bestVs - a.bestVs).slice(0, top),
  };
}

export async function handleAccountApi(request, env, url, cors = {}) {
  const method = request.method.toUpperCase();
  const path = url.pathname;

  const isAccountPath = path.startsWith('/api/auth/')
    || path === '/api/account'
    || path === '/api/account/password'
    || path === '/api/account/sessions'
    || path === '/api/account/sessions/revoke'
    || path === '/api/dashboard'
    || path === '/api/flights'
    || path === '/api/flights/sync'
    || path === '/api/prefs'
    || path === '/api/leaderboard'
    || path === '/api/billing/checkout'
    || path === '/api/billing/portal'
    || path === '/api/billing/webhook'
    || path === '/api/telemetry/launch'
    || path === '/api/bridge/presence'
    || path === '/api/bridge/discover'
    || path === '/api/live'
    || path === '/api/live/ingest'
    || path === '/api/live/track'
    || path === '/api/live/ticket'
    || path === '/api/live/ws'
    || path === '/api/live/clear'
    || path === '/api/live/public'
    || path === '/api/overlay'
    || path === '/api/overlay/key';
  if (!isAccountPath) return null;

  try {
    const db = requireDb(env);

    // ── Create an account ──────────────────────────────────────────
    if (path === '/api/auth/signup' && method === 'POST') {
      const body = await readJson(request);
      const emailProblem = validateEmail(body.email);
      if (emailProblem) throw new ApiError(400, emailProblem);
      const passwordProblem = validatePassword(body.password);
      if (passwordProblem) throw new ApiError(400, passwordProblem);
      const usernameProblem = validateUsername(body.username);
      if (usernameProblem) throw new ApiError(400, usernameProblem);

      const email = String(body.email).trim();
      const emailNorm = normalizeEmail(email);
      const username = String(body.username).trim();
      const usernameNorm = normalizeUsername(username);

      const takenEmail = await db.prepare('SELECT id FROM users WHERE email_norm = ?').bind(emailNorm).first();
      if (takenEmail) throw new ApiError(409, 'An account with that email already exists. Sign in instead.');
      const takenName = await db.prepare('SELECT id FROM users WHERE username_norm = ?').bind(usernameNorm).first();
      if (takenName) throw new ApiError(409, 'That username is taken. Try another.');

      const now = Date.now();
      const userId = newId();
      // The full name is part of the profile but is not used to sign in, so a
      // client that does not send one still gets an account: it falls back to
      // the username. Accepting the terms, though, is required.
      const fullName = text(body.name ?? body.fullName, 80);
      if (fullName && fullName.length < 2) throw new ApiError(400, 'Enter your full name.');
      if (body.acceptedTerms !== true) {
        throw new ApiError(400, 'Accept the Terms of Service and Privacy Policy to create an account.');
      }
      const password = await hashPassword(String(body.password), env.PBKDF2_ITERATIONS);
      await db.prepare(
        `INSERT INTO users (id, email, email_norm, username, username_norm, name, password_hash, password_salt,
                            iterations, avatar, prefs, email_verified_at, terms_at, failed_attempts, locked_until,
                            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, 0, 0, ?, ?)`,
      ).bind(userId, email, emailNorm, username, usernameNorm, fullName || username,
        password.password_hash, password.password_salt, password.iterations,
        JSON.stringify({ publicLive: body.publicLive === true ? 1 : 0 }), now, now, now).run();

      const token = await createSession(env, userId, request, now,
        body.remember === false ? SESSION_SHORT_TTL_MS : SESSION_TTL_MS);
      const verifyToken = await issueEmailToken(env, userId, 'verify', VERIFY_TTL_MS);
      const mail = verificationMail(appBase(env), verifyToken);
      const delivery = await sendMail(env, { to: email, subject: mail.subject, text: mail.text });

      const row = await db.prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`).bind(userId).first();
      return json(201, {
        ok: true,
        token,
        user: userView(row, env),
        verification: {
          sent: delivery.sent,
          reason: delivery.reason || null,
          // Only ever returned when no mail provider is configured, so a local
          // or staging deployment can finish the flow without pretending.
          devLink: delivery.sent ? null : mail.link,
        },
      }, cors);
    }

    // ── Sign in with Google, Apple or Discord ──────────────────────
    if (path === '/api/auth/providers' && method === 'GET') {
      return json(200, { ok: true, providers: readyProviders(env).map(id => ({ id, name: providerName(id) })) }, cors);
    }

    if (path === '/api/auth/oauth/start' && method === 'GET') {
      const provider = url.searchParams.get('provider') || '';
      if (!readyProviders(env).includes(provider)) throw new ApiError(404, 'That sign-in option is not available.');
      const intent = {
        signup: url.searchParams.get('intent') === 'signup',
        terms: url.searchParams.get('terms') === '1',
        share: url.searchParams.get('share') === '1',
        remember: url.searchParams.get('remember') !== '0',
        next: safeAppPath(url.searchParams.get('next')),
        app: url.searchParams.get('app') === 'ios',
      };
      const state = randomToken(24), nonce = randomToken(16), now = Date.now();
      await db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(now).run();
      await db.prepare('INSERT INTO oauth_states (state_hash, provider, nonce, intent, expires_at) VALUES (?, ?, ?, ?, ?)')
        .bind(await sha256(state), provider, nonce, JSON.stringify(intent), now + OAUTH_TTL_MS).run();
      return Response.redirect(authorizeUrl(provider, env, { redirectUri: oauthRedirect(env, provider), state, nonce }), 302);
    }

    const callback = path.match(/^\/api\/auth\/oauth\/callback\/(google|apple|discord)$/);
    if (callback && (method === 'GET' || method === 'POST')) {
      return await oauthCallback(request, env, url, callback[1]);
    }

    // ── Sign in ────────────────────────────────────────────────────
    if (path === '/api/auth/login' && method === 'POST') {
      const body = await readJson(request);
      // One field accepts either the address or the username. A value with an
      // @ is an email; anything else is looked up as a username, so an account
      // that chose a username containing @ is still unambiguous.
      const identifier = String(body.identifier ?? body.email ?? '').trim();
      const emailNorm = identifier.includes('@') ? normalizeEmail(identifier) : '';
      const usernameNorm = identifier.includes('@') ? '' : normalizeUsername(identifier);
      const password = String(body.password == null ? '' : body.password);
      if ((!emailNorm && !usernameNorm) || !password) {
        throw new ApiError(400, 'Enter your email or username and your password.');
      }

      const record = emailNorm
        ? await db.prepare(
          `SELECT ${USER_COLUMNS}, u.password_hash, u.password_salt, u.iterations, u.failed_attempts, u.locked_until
             FROM users u WHERE u.email_norm = ?`,
        ).bind(emailNorm).first()
        : await db.prepare(
          `SELECT ${USER_COLUMNS}, u.password_hash, u.password_salt, u.iterations, u.failed_attempts, u.locked_until
             FROM users u WHERE u.username_norm = ?`,
        ).bind(usernameNorm).first();
      // One message for an unknown identifier and a wrong password, so the
      // endpoint cannot be used to discover which accounts exist.
      const rejected = new ApiError(401, 'That email or username and password do not match an account.');
      if (!record) throw rejected;

      const now = Date.now();
      if (Number(record.locked_until) > now) {
        const minutes = Math.max(1, Math.ceil((Number(record.locked_until) - now) / 60000));
        throw new ApiError(429, `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
      }
      if (!(await verifyPassword(password, record))) {
        const failed = Number(record.failed_attempts) + 1;
        const lockedUntil = failed >= MAX_FAILED ? now + LOCK_MS : 0;
        await db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?')
          .bind(failed >= MAX_FAILED ? 0 : failed, lockedUntil, record.id).run();
        throw rejected;
      }
      await db.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?').bind(record.id).run();
      const token = await createSession(env, record.id, request, now,
        body.remember === false ? SESSION_SHORT_TTL_MS : SESSION_TTL_MS);
      return json(200, { ok: true, token, user: userView(record, env) }, cors);
    }

    // ── Who am I ───────────────────────────────────────────────────
    if (path === '/api/auth/session' && method === 'GET') {
      const { user } = await authenticate(request, env);
      return json(200, { ok: true, user: userView(user, env) }, cors);
    }

    // ── A one-time hand-off into the local bridge page ─────────────
    // The tablet is signed in on the hosted HTTPS origin, but the bridge page
    // is served over plain HTTP on the LAN. The token cannot cross that origin
    // boundary in a URL, so the hosted page asks for a short-lived, single-use
    // code and puts it in the fragment. The bridge never receives it (fragments
    // are not sent to servers); the local page exchanges it in the background.
    if (path === '/api/auth/handoff' && method === 'POST') {
      const { user } = await authenticate(request, env);
      await db.prepare('DELETE FROM email_tokens WHERE user_id = ? AND purpose = ?')
        .bind(user.id, 'handoff').run();
      const token = await issueEmailToken(env, user.id, 'handoff', HANDOFF_TTL_MS);
      return json(200, { ok: true, code: token, expiresAt: Date.now() + HANDOFF_TTL_MS }, cors);
    }

    if (path === '/api/auth/exchange' && method === 'POST') {
      const body = await readJson(request, 4096);
      const token = String(body.token || body.code || '').trim();
      if (!token) throw new ApiError(400, 'That hand-off code is missing.');
      const row = await db.prepare(
        'SELECT token_hash, user_id, expires_at, used_at FROM email_tokens WHERE token_hash = ? AND purpose = ?',
      ).bind(await sha256(token), 'handoff').first();
      if (!row || row.used_at || Number(row.expires_at) < Date.now()) {
        throw new ApiError(401, 'That hand-off has expired. Open the PC map from your account again.');
      }
      const now = Date.now();
      await db.prepare('UPDATE email_tokens SET used_at = ? WHERE token_hash = ?')
        .bind(now, row.token_hash).run();
      const session = await createSession(env, row.user_id, request, now);
      const user = await db.prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`)
        .bind(row.user_id).first();
      return json(200, { ok: true, token: session, user: userView(user, env) }, cors);
    }

    // ── Sign out ───────────────────────────────────────────────────
    if (path === '/api/auth/logout' && method === 'POST') {
      const { sessionId } = await authenticate(request, env);
      await db.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
      return json(200, { ok: true }, cors);
    }

    // ── Confirm an email address ───────────────────────────────────
    if (path === '/api/auth/verify' && method === 'POST') {
      const body = await readJson(request, 4096);
      const token = String(body.token || '').trim();
      if (!token) throw new ApiError(400, 'That confirmation link is incomplete.');
      const row = await db.prepare(
        'SELECT token_hash, user_id, expires_at, used_at FROM email_tokens WHERE token_hash = ? AND purpose = ?',
      ).bind(await sha256(token), 'verify').first();
      if (!row || row.used_at || Number(row.expires_at) < Date.now()) {
        throw new ApiError(400, 'That link has expired. Request a new confirmation email from Settings.');
      }
      const now = Date.now();
      await db.prepare('UPDATE email_tokens SET used_at = ? WHERE token_hash = ?').bind(now, row.token_hash).run();
      await db.prepare('UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?')
        .bind(now, now, row.user_id).run();
      return json(200, { ok: true, verified: true }, cors);
    }

    // ── Ask for another confirmation email ─────────────────────────
    if (path === '/api/auth/resend' && method === 'POST') {
      const { user } = await authenticate(request, env);
      if (user.email_verified_at) return json(200, { ok: true, alreadyVerified: true }, cors);
      const recent = await db.prepare(
        'SELECT created_at FROM email_tokens WHERE user_id = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1',
      ).bind(user.id, 'verify').first();
      if (recent && Date.now() - Number(recent.created_at) < 60 * 1000) {
        throw new ApiError(429, 'A confirmation email was just sent. Give it a minute before asking again.');
      }
      const token = await issueEmailToken(env, user.id, 'verify', VERIFY_TTL_MS);
      const mail = verificationMail(appBase(env), token);
      const delivery = await sendMail(env, { to: user.email, subject: mail.subject, text: mail.text });
      return json(200, {
        ok: true, sent: delivery.sent, reason: delivery.reason || null,
        devLink: delivery.sent ? null : mail.link,
      }, cors);
    }

    // ── Forgot password ────────────────────────────────────────────
    if (path === '/api/auth/forgot' && method === 'POST') {
      const body = await readJson(request, 4096);
      const emailProblem = validateEmail(body.email);
      if (emailProblem) throw new ApiError(400, emailProblem);
      const emailNorm = normalizeEmail(body.email);
      const record = await db.prepare('SELECT id, email FROM users WHERE email_norm = ?').bind(emailNorm).first();
      // The same answer either way: this endpoint must not reveal which
      // addresses have accounts.
      const generic = { ok: true, sent: true };
      if (!record) return json(200, generic, cors);
      // One reset email a minute per account, so the form cannot be used to flood an inbox.
      const recent = await db.prepare('SELECT 1 FROM email_tokens WHERE user_id = ? AND purpose = ? AND created_at > ?')
        .bind(record.id, 'reset', Date.now() - 60 * 1000).first();
      if (recent) return json(200, generic, cors);
      const token = await issueEmailToken(env, record.id, 'reset', RESET_TTL_MS);
      const mail = resetMail(appBase(env), token);
      const delivery = await sendMail(env, { to: record.email, subject: mail.subject, text: mail.text });
      // Never return the link itself in production: whoever typed the address would get the account.
      if (!devLinks(env)) return json(200, generic, cors);
      return json(200, { ok: true, sent: delivery.sent, reason: delivery.reason || null, devLink: delivery.sent ? null : mail.link }, cors);
    }

    // ── Choose a new password from a reset link ────────────────────
    if (path === '/api/auth/reset' && method === 'POST') {
      const body = await readJson(request, 4096);
      const token = String(body.token || '').trim();
      const problem = validatePassword(body.password);
      if (problem) throw new ApiError(400, problem);
      if (!token) throw new ApiError(400, 'That reset link is incomplete.');
      const row = await db.prepare(
        'SELECT token_hash, user_id, expires_at, used_at FROM email_tokens WHERE token_hash = ? AND purpose = ?',
      ).bind(await sha256(token), 'reset').first();
      if (!row || row.used_at || Number(row.expires_at) < Date.now()) {
        throw new ApiError(400, 'That reset link has expired or was already used. Request a new one.');
      }
      const now = Date.now();
      const password = await hashPassword(String(body.password), env.PBKDF2_ITERATIONS);
      await db.prepare(
        `UPDATE users SET password_hash = ?, password_salt = ?, iterations = ?, failed_attempts = 0,
                          locked_until = 0, updated_at = ? WHERE id = ?`,
      ).bind(password.password_hash, password.password_salt, password.iterations, now, row.user_id).run();
      await db.prepare('UPDATE email_tokens SET used_at = ? WHERE token_hash = ?').bind(now, row.token_hash).run();
      // A reset is the recovery path for a suspected compromise: every other
      // device is signed out, and this browser gets a fresh session.
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id).run();
      const session = await createSession(env, row.user_id, request, now);
      const user = await db.prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`).bind(row.user_id).first();
      return json(200, { ok: true, token: session, user: userView(user, env) }, cors);
    }

    // ── Everything below needs a signed-in session ─────────────────
    if (path === '/api/account' && method === 'PATCH') {
      const { user } = await authenticate(request, env);
      const body = await readJson(request, MAX_AVATAR_CHARS + MAX_PREFS_BYTES + 4096);
      const now = Date.now();
      const updates = [];
      const values = [];

      if (body.username != null) {
        const problem = validateUsername(body.username);
        if (problem) throw new ApiError(400, problem);
        const username = String(body.username).trim();
        const usernameNorm = normalizeUsername(username);
        if (usernameNorm !== String(user.username).toLowerCase()) {
          const taken = await db.prepare('SELECT id FROM users WHERE username_norm = ? AND id <> ?')
            .bind(usernameNorm, user.id).first();
          if (taken) throw new ApiError(409, 'That username is taken. Try another.');
        }
        updates.push('username = ?', 'username_norm = ?');
        values.push(username, usernameNorm);
      }

      if (body.name !== undefined) {
        const name = text(body.name, 80);
        if (name.length < 2) throw new ApiError(400, 'Enter your full name.');
        updates.push('name = ?');
        values.push(name);
      }

      if (body.avatar !== undefined) {
        if (body.avatar === null || body.avatar === '') {
          updates.push('avatar = NULL');
        } else {
          const avatar = String(body.avatar);
          if (avatar.length > MAX_AVATAR_CHARS) throw new ApiError(413, 'That picture is too large. Choose a smaller one.');
          if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar)) {
            throw new ApiError(400, 'The profile picture must be a PNG, JPEG or WebP image.');
          }
          updates.push('avatar = ?');
          values.push(avatar);
        }
      }

      if (body.prefs !== undefined) {
        if (!body.prefs || typeof body.prefs !== 'object' || Array.isArray(body.prefs)) {
          throw new ApiError(400, 'Preferences must be an object.');
        }
        const encoded = JSON.stringify(body.prefs);
        if (encoded.length > MAX_PREFS_BYTES) throw new ApiError(413, 'Those preferences are too large to sync.');
        updates.push('prefs = ?');
        values.push(encoded);
      }

      if (!updates.length) throw new ApiError(400, 'Nothing to change.');
      updates.push('updated_at = ?');
      values.push(now, user.id);
      await db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).bind(...values).run();
      const updated = await db.prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`).bind(user.id).first();
      return json(200, { ok: true, user: userView(updated, env) }, cors);
    }

    if (path === '/api/account/password' && method === 'POST') {
      const { user, sessionId } = await authenticate(request, env);
      const body = await readJson(request, 4096);
      const current = String(body.current || '');
      const next = String(body.next || body.password || '');
      const problem = validatePassword(next);
      if (problem) throw new ApiError(400, problem);
      if (current === next) throw new ApiError(400, 'Choose a password different from the current one.');
      const record = await db.prepare('SELECT password_hash, password_salt, iterations FROM users WHERE id = ?')
        .bind(user.id).first();
      if (record.password_hash && !(await verifyPassword(current, record))) throw new ApiError(401, 'That current password is not right.');
      const password = await hashPassword(next, env.PBKDF2_ITERATIONS);
      const now = Date.now();
      await db.prepare(
        'UPDATE users SET password_hash = ?, password_salt = ?, iterations = ?, updated_at = ? WHERE id = ?',
      ).bind(password.password_hash, password.password_salt, password.iterations, now, user.id).run();
      // Every other device is signed out; this one keeps working.
      await db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(user.id, sessionId).run();
      return json(200, { ok: true }, cors);
    }

    if (path === '/api/account' && method === 'DELETE') {
      const { user } = await authenticate(request, env);
      const body = await readJson(request, 4096);
      const record = await db.prepare('SELECT username_norm, password_hash, password_salt, iterations, pro_until FROM users WHERE id = ?')
        .bind(user.id).first();
      const confirmed = record.password_hash
        ? await verifyPassword(String(body.password || ''), record)
        : normalizeUsername(String(body.password || '')) === record.username_norm;
      if (!confirmed) throw new ApiError(401, record.password_hash ? 'That password is not right.' : 'Type your username to confirm.');
      // Deleting must not leave a Stripe subscription charging someone with no account.
      if (Number(record.pro_until) > Date.now()) {
        throw new ApiError(409, 'Cancel Stratos Pro first (Pro page, Manage subscription), then delete the account.');
      }
      await db.batch(['identities', 'live_public', 'live_tickets', 'flights', 'email_tokens', 'sessions']
        .map(table => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(user.id))
        .concat(db.prepare('DELETE FROM users WHERE id = ?').bind(user.id)));
      return json(200, { ok: true }, cors);
    }

    if (path === '/api/account/sessions' && method === 'GET') {
      const { user, sessionId } = await authenticate(request, env);
      const rows = await db.prepare(
        'SELECT id, label, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC',
      ).bind(user.id).all();
      return json(200, {
        ok: true,
        sessions: (rows.results || []).map(row => ({
          id: row.id,
          label: row.label || 'Browser',
          createdAt: row.created_at,
          lastSeenAt: row.last_seen_at,
          expiresAt: row.expires_at,
          current: row.id === sessionId,
        })),
      }, cors);
    }

    if (path === '/api/account/sessions/revoke' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const body = await readJson(request, 4096);
      const id = String(body.id || '');
      if (!id) throw new ApiError(400, 'Name the session to sign out.');
      const result = await db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').bind(id, user.id).run();
      if (!result.meta || !result.meta.changes) throw new ApiError(404, 'That session was already signed out.');
      return json(200, { ok: true }, cors);
    }

    // ── Preferences ────────────────────────────────────────────────
    if (path === '/api/prefs' && method === 'GET') {
      const { user } = await authenticate(request, env);
      return json(200, { ok: true, prefs: safeParse(user.prefs, {}) }, cors);
    }

    if (path === '/api/prefs' && method === 'PUT') {
      const { user } = await authenticate(request, env);
      const body = await readJson(request, MAX_PREFS_BYTES + 4096);
      const prefs = body.prefs && typeof body.prefs === 'object' && !Array.isArray(body.prefs) ? body.prefs : null;
      if (!prefs) throw new ApiError(400, 'Preferences must be an object.');
      // Merge, never replace: a page that saves two settings must not wipe the
      // others (the Stratos traffic opt-in was lost every time Account saved).
      const current = await db.prepare('SELECT prefs FROM users WHERE id = ?').bind(user.id).first();
      const merged = { ...safeParse(current && current.prefs, {}), ...prefs };
      const encoded = JSON.stringify(merged);
      if (encoded.length > MAX_PREFS_BYTES) throw new ApiError(413, 'Those preferences are too large to sync.');
      await db.prepare('UPDATE users SET prefs = ?, updated_at = ? WHERE id = ?').bind(encoded, Date.now(), user.id).run();
      return json(200, { ok: true, prefs: merged }, cors);
    }

    // ── Stratos Pro (Stripe) ───────────────────────────────────────
    if (path === '/api/billing/checkout' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const body = await readJson(request);
      if (!['monthly', 'yearly'].includes(body.plan)) throw new ApiError(400, 'Choose the monthly or yearly plan.');
      const price = priceFor(env, body.plan);
      if (!price || !env.STRIPE_SECRET_KEY) throw new ApiError(503, 'Stratos Pro is not open for sign-ups yet. Check back soon.');
      const base = appBase(env);
      const session = await stripe(env, '/checkout/sessions', {
        mode: 'subscription',
        client_reference_id: user.id,
        ...(user.stripe_customer ? { customer: user.stripe_customer } : { customer_email: user.email }),
        line_items: { 0: { price, quantity: 1 } },
        // The code box (for EARLYPILOT) only for accounts from before Pro launched.
        ...(earlySupporter(env, user) ? { allow_promotion_codes: 'true' } : {}),
        custom_text: { submit: { message: 'Pro starts now and renews automatically at this price until you cancel from the Stratos Pro page. First payment refundable within 14 days. Terms: stratos-tracker.com/app/terms.html' } },
        subscription_data: { metadata: { user_id: user.id } },
        success_url: `${base}/app/pro.html?done=1`,
        cancel_url: `${base}/app/pro.html`,
      }).catch(e => { throw new ApiError(e.status || 502, e.message); });
      return json(200, { ok: true, url: session.url }, cors);
    }

    if (path === '/api/billing/portal' && method === 'POST') {
      const { user } = await authenticate(request, env);
      if (!user.stripe_customer) throw new ApiError(404, 'There is no Stratos Pro subscription on this account yet.');
      const base = appBase(env);
      const portal = await stripe(env, '/billing_portal/sessions', { customer: user.stripe_customer, return_url: `${base}/app/pro.html` })
        .catch(e => { throw new ApiError(e.status || 502, e.message); });
      return json(200, { ok: true, url: portal.url }, cors);
    }

    // ── Desktop launch → Google Analytics (Measurement Protocol) ───
    // The app only calls this after the pilot accepted analytics; the GA secret stays here.
    if (path === '/api/telemetry/launch' && method === 'POST') {
      const body = await readJson(request);
      const cid = String(body.cid || '');
      if (!/^\d{1,12}\.\d{1,12}$/.test(cid)) throw new ApiError(400, 'Bad client id.');
      if (env.GA_API_SECRET) {
        await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=G-YXEVM7XW7R&api_secret=${encodeURIComponent(env.GA_API_SECRET)}`, {
          method: 'POST',
          body: JSON.stringify({ client_id: cid, events: [{ name: 'desktop_launch', params: {
            app_version: text(body.version, 20), platform: text(body.platform, 30), engagement_time_msec: 1,
          } }] }),
        }).catch(() => {});
      }
      return json(200, { ok: true }, cors);
    }

    if (path === '/api/billing/webhook' && method === 'POST') {
      const payload = await request.text();
      if (!(await verifyStripeSignature(payload, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET))) {
        throw new ApiError(400, 'Invalid signature.');
      }
      const event = safeParse(payload, null);
      const obj = event && event.data && event.data.object;
      if (event && obj) {
        if (event.type === 'checkout.session.completed' && obj.client_reference_id && obj.customer) {
          await db.prepare('UPDATE users SET stripe_customer = ?, updated_at = ? WHERE id = ?').bind(String(obj.customer), Date.now(), String(obj.client_reference_id)).run();
        }
        // The Stripe account also sells other products (Purseward): only Stratos prices touch Pro.
        if (/^customer\.subscription\.(created|updated|deleted)$/.test(event.type) && obj.customer && isStratosSubscription(env, obj)) {
          const until = event.type.endsWith('deleted') ? 0 : proUntilFor(obj);
          const userId = obj.metadata && obj.metadata.user_id;
          if (userId) await db.prepare('UPDATE users SET stripe_customer = COALESCE(stripe_customer, ?), pro_until = ?, updated_at = ? WHERE id = ?').bind(String(obj.customer), until, Date.now(), String(userId)).run();
          else await db.prepare('UPDATE users SET pro_until = ?, updated_at = ? WHERE stripe_customer = ?').bind(until, Date.now(), String(obj.customer)).run();
        }
      }
      return json(200, { ok: true, received: true }, {});
    }

    // ── Leaderboard (public; opt-in pilots only, usernames only) ───
    if (path === '/api/leaderboard' && method === 'GET') {
      const range = monthRange(url.searchParams.get('month'));
      if (!range) throw new ApiError(400, 'month must be YYYY-MM.');
      const rows = await db.prepare(
        `SELECT u.username AS pilot, COUNT(*) AS flights, SUM(f.duration_sec) AS secs, SUM(f.distance_nm) AS nm,
                MAX(CASE WHEN CAST(json_extract(f.data, '$.landing.vsFpm') AS REAL) BETWEEN -1500 AND -20
                         THEN CAST(json_extract(f.data, '$.landing.vsFpm') AS REAL) END) AS best_vs
           FROM flights f JOIN users u ON u.id = f.user_id
          WHERE json_extract(u.prefs, '$.leaderboard') = 1 AND f.ended_at >= ? AND f.ended_at < ?
          GROUP BY u.id`,
      ).bind(range.from, range.to).all();
      return json(200, { ok: true, month: range.month, ...leaderboardTables(rows.results || []) }, { ...cors, 'Cache-Control': 'public, max-age=300' });
    }

    // ── Logbook ────────────────────────────────────────────────────
    if (path === '/api/flights' && method === 'GET') {
      const { user } = await authenticate(request, env);
      const rows = await db.prepare(
        'SELECT data FROM flights WHERE user_id = ? ORDER BY started_at DESC LIMIT 2000',
      ).bind(user.id).all();
      const flights = [];
      for (const row of rows.results || []) {
        const parsed = safeParse(row.data, null);
        if (parsed) flights.push(parsed);
      }
      return json(200, { ok: true, flights }, cors);
    }

    if (path === '/api/flights/sync' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const body = await readJson(request, MAX_SYNC_BODY);
      const list = Array.isArray(body.flights) ? body.flights.slice(0, MAX_FLIGHTS) : [];
      if (!list.length) return json(200, { ok: true, added: 0, updated: 0, total: 0 }, cors);
      const now = Date.now();
      let written = 0;
      const statements = [];
      for (const raw of list) {
        const flight = compactFlight(raw);
        if (!flight) continue;
        statements.push(
          db.prepare(
            `INSERT INTO flights (user_id, id, callsign, dep, arr, aircraft, icao, registration,
                                  started_at, ended_at, duration_sec, distance_nm, data, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, id) DO UPDATE SET
               callsign = excluded.callsign, dep = excluded.dep, arr = excluded.arr,
               aircraft = excluded.aircraft, icao = excluded.icao, registration = excluded.registration,
               started_at = excluded.started_at, ended_at = excluded.ended_at,
               duration_sec = excluded.duration_sec, distance_nm = excluded.distance_nm,
               data = excluded.data, updated_at = excluded.updated_at
             WHERE excluded.updated_at >= flights.updated_at`,
          ).bind(user.id, flight.id, flight.callsign, flight.dep, flight.arr, flight.aircraft, flight.icao,
            flight.registration, flight.started, flight.ended, flight.duration, flight.distance, flight.data, now),
        );
        written++;
      }
      if (statements.length) await db.batch(statements);
      const total = await db.prepare('SELECT COUNT(*) AS n FROM flights WHERE user_id = ?').bind(user.id).first();
      return json(200, { ok: true, received: written, total: Number(total && total.n) || 0 }, cors);
    }

    // ── Dashboard ──────────────────────────────────────────────────
    if (path === '/api/dashboard' && method === 'GET') {
      const { user } = await authenticate(request, env);
      const totals = await db.prepare(
        'SELECT COUNT(*) AS flights, COALESCE(SUM(duration_sec), 0) AS seconds, COALESCE(SUM(distance_nm), 0) AS distance FROM flights WHERE user_id = ?',
      ).bind(user.id).first();
      const recentRows = await db.prepare(
        `SELECT id, callsign, dep, arr, aircraft, icao, registration, started_at, ended_at,
                duration_sec, distance_nm
           FROM flights WHERE user_id = ? ORDER BY started_at DESC LIMIT 8`,
      ).bind(user.id).all();
      const aircraftRows = await db.prepare(
        `SELECT CASE WHEN icao <> '' THEN icao ELSE aircraft END AS name,
                COUNT(*) AS flights, COALESCE(SUM(duration_sec), 0) AS seconds
           FROM flights WHERE user_id = ? AND (icao <> '' OR aircraft <> '')
          GROUP BY name ORDER BY flights DESC, seconds DESC LIMIT 8`,
      ).bind(user.id).all();
      const live = await liveSnapshot(env, user.id);
      return json(200, {
        ok: true,
        user: userView(user, env),
        totals: {
          flights: Number(totals && totals.flights) || 0,
          seconds: Math.round(Number(totals && totals.seconds) || 0),
          distanceNm: Math.round(Number(totals && totals.distance) || 0),
        },
        recent: (recentRows.results || []).map(row => ({
          id: row.id,
          callsign: row.callsign,
          dep: row.dep,
          arr: row.arr,
          aircraft: row.aircraft,
          icao: row.icao,
          registration: row.registration,
          startedAt: row.started_at,
          endedAt: row.ended_at,
          durationSec: row.duration_sec,
          distanceNm: row.distance_nm,
        })),
        aircraft: (aircraftRows.results || []).map(row => ({
          name: row.name,
          flights: Number(row.flights) || 0,
          seconds: Math.round(Number(row.seconds) || 0),
        })),
        live,
      }, cors);
    }

    // ── Bridge presence ────────────────────────────────────────────
    // The PC advertises the LAN URL of the bridge it found. The record lives in
    // the account's existing Durable Object, so it expires naturally and no new
    // D1 table or migration is needed. Only the authenticated account can read
    // its own list; the URL is validated as a private HTTP address by the object.
    if (path === '/api/bridge/presence' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const raw = await request.text();
      if (raw.length > 4096) throw new ApiError(413, 'That bridge record is too large.');
      const forwarded = await liveStub(env, user.id).fetch(new Request('https://live.internal/bridge/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: raw,
      }));
      return json(forwarded.status, await forwarded.json(), cors);
    }

    if (path === '/api/bridge/discover' && method === 'GET') {
      const { user } = await authenticate(request, env);
      const forwarded = await liveStub(env, user.id)
        .fetch(new Request('https://live.internal/bridge/discover'));
      return json(forwarded.status, await forwarded.json(), cors);
    }

    // ── Live flight ────────────────────────────────────────────────
    if (path === '/api/live' && method === 'GET') {
      const { user } = await authenticate(request, env);
      return json(200, await liveSnapshot(env, user.id), cors);
    }

    // The flown path from the gate, sent by the bridge about once a minute.
    if (path === '/api/live/track' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const raw = await request.text();
      if (raw.length > 128 * 1024) throw new ApiError(413, 'That track is too large.');
      const forwarded = await liveStub(env, user.id).fetch(new Request('https://live.internal/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: raw,
      }));
      return json(forwarded.status, await forwarded.json(), cors);
    }

    if (path === '/api/live/ingest' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const raw = await request.text();
      if (raw.length > 64 * 1024) throw new ApiError(413, 'That snapshot is too large.');
      const stub = liveStub(env, user.id);
      const forwarded = await stub.fetch(new Request('https://live.internal/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: raw,
      }));
      const payload = await forwarded.json();
      // Opted-in pilots also appear on the public Stratos traffic layer (at most one write per 10 s).
      if (forwarded.ok && safeParse(user.prefs, {}).publicLive) {
        const row = publicLiveRow(safeParse(raw, null));
        if (row) {
          const now = Date.now();
          await db.prepare(
            `INSERT INTO live_public (user_id, callsign, type, dep, dest, lat, lon, alt, gs, hdg, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET callsign = excluded.callsign, type = excluded.type, dep = excluded.dep,
               dest = excluded.dest, lat = excluded.lat, lon = excluded.lon, alt = excluded.alt, gs = excluded.gs,
               hdg = excluded.hdg, updated_at = excluded.updated_at
             WHERE live_public.updated_at < ?`,
          ).bind(user.id, row.callsign, row.type, row.dep, row.dest, row.lat, row.lon, row.alt, row.gs, row.hdg, now, now - 10000).run();
        }
      }
      return json(forwarded.status, payload, cors);
    }

    // ── Public Stratos traffic (opt-in pilots only, last 2 minutes) ─
    // ── Stream overlay (Pro) ───────────────────────────────────────
    // OBS loads a page with a link it cannot sign in from, so the link carries its own
    // key: "<user id>.<secret>". It reads this pilot's live flight and nothing else;
    // only a hash is kept (prefs.overlayKey), and making a new key retires the old one.
    if (path === '/api/overlay/key' && method === 'POST') {
      const { user } = await authenticate(request, env);
      if (!(Number(user.pro_until) > Date.now())) throw new ApiError(403, 'The stream overlay is part of Stratos Pro.');
      const secret = randomToken(24);
      const current = await db.prepare('SELECT prefs FROM users WHERE id = ?').bind(user.id).first();
      const prefs = { ...safeParse(current && current.prefs, {}), overlayKey: await sha256(secret) };
      await db.prepare('UPDATE users SET prefs = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(prefs), Date.now(), user.id).run();
      return json(200, { ok: true, key: `${user.id}.${secret}` }, cors);
    }

    if (path === '/api/overlay' && method === 'GET') {
      const key = String(url.searchParams.get('key') || '');
      const dot = key.lastIndexOf('.');
      const userId = dot > 0 ? key.slice(0, dot) : '';
      const secret = dot > 0 ? key.slice(dot + 1) : '';
      if (!userId || secret.length < 20 || key.length > 200) throw new ApiError(401, 'This overlay link is not valid. Make a new one on the overlay page.');
      const row = await db.prepare('SELECT prefs, pro_until FROM users WHERE id = ?').bind(userId).first();
      const stored = row && safeParse(row.prefs, {}).overlayKey;
      if (!stored || stored !== await sha256(secret)) throw new ApiError(401, 'This overlay link is not valid. Make a new one on the overlay page.');
      if (!(Number(row.pro_until) > Date.now())) throw new ApiError(403, 'The stream overlay is part of Stratos Pro.');
      return json(200, await liveSnapshot(env, userId), { ...cors, 'Cache-Control': 'no-store' });
    }

    if (path === '/api/live/public' && method === 'GET') {
      const rows = await db.prepare(
        `SELECT u.username AS pilot, l.callsign, l.type, l.dep, l.dest, l.lat, l.lon, l.alt, l.gs, l.hdg, l.updated_at AS at
           FROM live_public l JOIN users u ON u.id = l.user_id
          WHERE json_extract(u.prefs, '$.publicLive') = 1 AND l.updated_at > ?
          LIMIT 2000`,
      ).bind(Date.now() - 120000).all();
      return json(200, { ok: true, pilots: rows.results || [] }, { ...cors, 'Cache-Control': 'public, max-age=10' });
    }

    if (path === '/api/live/clear' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const stub = liveStub(env, user.id);
      const forwarded = await stub.fetch(new Request('https://live.internal/clear', { method: 'POST' }));
      await db.prepare('DELETE FROM live_public WHERE user_id = ?').bind(user.id).run();
      return json(forwarded.status, await forwarded.json(), cors);
    }

    if (path === '/api/live/ticket' && method === 'POST') {
      const { user } = await authenticate(request, env);
      const ticket = randomToken(24);
      const now = Date.now();
      await db.prepare(
        'INSERT INTO live_tickets (token_hash, user_id, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)',
      ).bind(await sha256(ticket), user.id, now, now + TICKET_TTL_MS).run();
      // Housekeeping: an expired ticket can never be used again.
      await db.prepare('DELETE FROM live_tickets WHERE expires_at < ?').bind(now - 10 * 60 * 1000).run();
      return json(200, { ok: true, ticket, expiresAt: now + TICKET_TTL_MS }, cors);
    }

    if (path === '/api/live/ws' && method === 'GET') {
      const ticket = String(url.searchParams.get('ticket') || '').trim();
      if (!ticket) throw new ApiError(401, 'A live connection needs a ticket.');
      const tokenHash = await sha256(ticket);
      const row = await db.prepare('SELECT user_id, expires_at, used_at FROM live_tickets WHERE token_hash = ?')
        .bind(tokenHash).first();
      if (!row || row.used_at || Number(row.expires_at) < Date.now()) {
        throw new ApiError(401, 'That live ticket has expired. Reload the page.');
      }
      await db.prepare('UPDATE live_tickets SET used_at = ? WHERE token_hash = ?').bind(Date.now(), tokenHash).run();
      // The upgrade is proxied to the account's own room. The room is chosen
      // from the authenticated row, never from anything the client sent.
      return liveStub(env, row.user_id).fetch(request);
    }

    return json(404, { ok: false, error: `Not found: ${method} ${path}` }, cors);
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    if (status >= 500) console.error('account api error:', error && error.stack ? error.stack : error);
    return json(status, { ok: false, error: (error && error.message) || 'Account service error' }, cors);
  }
}
