/* Sign in with Google, Apple or Discord.
 *
 * A provider shows up only when its credentials are set as Worker secrets:
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
 *   DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET
 *   APPLE_CLIENT_ID (the Services ID), APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (the .p8 text)
 *
 * The code is exchanged server to server over TLS, so the id_token claims in
 * that answer are trusted without fetching the providers' signing keys
 * (OpenID Connect Core 3.1.3.7, for a confidential client).
 */

const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = text => atob(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '='));

export function decodeJwt(token) {
  const part = String(token || '').split('.')[1];
  if (!part) return null;
  try { return JSON.parse(decodeURIComponent(escape(fromB64url(part)))); } catch (_) { return null; }
}

// Secrets pasted through a PowerShell pipe arrive with a trailing CR/LF, which the providers reject.
const cred = value => String(value || '').trim();

const PROVIDERS = {
  google: {
    name: 'Google',
    ready: env => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
    id: env => cred(env.GOOGLE_CLIENT_ID),
    secret: async env => cred(env.GOOGLE_CLIENT_SECRET),
    extra: { prompt: 'select_account' },
  },
  apple: {
    name: 'Apple',
    ready: env => Boolean(env.APPLE_CLIENT_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY),
    authorize: 'https://appleid.apple.com/auth/authorize',
    token: 'https://appleid.apple.com/auth/token',
    scope: 'name email',
    id: env => cred(env.APPLE_CLIENT_ID),
    secret: env => appleClientSecret(env),
    // Apple posts the answer back as a form when name or email is requested.
    extra: { response_mode: 'form_post' },
  },
  discord: {
    name: 'Discord',
    ready: env => Boolean(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
    authorize: 'https://discord.com/oauth2/authorize',
    token: 'https://discord.com/api/oauth2/token',
    scope: 'identify email',
    id: env => cred(env.DISCORD_CLIENT_ID),
    secret: async env => cred(env.DISCORD_CLIENT_SECRET),
    extra: { prompt: 'none' },
  },
};

export const providerName = id => (PROVIDERS[id] ? PROVIDERS[id].name : '');

/** The providers this deployment has credentials for, in display order. */
export function readyProviders(env) {
  return Object.keys(PROVIDERS).filter(id => PROVIDERS[id].ready(env));
}

export function authorizeUrl(id, env, { redirectUri, state, nonce }) {
  const p = PROVIDERS[id];
  const url = new URL(p.authorize);
  const params = { client_id: p.id(env), redirect_uri: redirectUri, response_type: 'code', scope: p.scope, state, ...p.extra };
  if (id !== 'discord') params.nonce = nonce;
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/** Exchange the code; returns { subject, email, emailVerified, name }. */
export async function exchangeCode(id, env, { code, redirectUri, nonce, appleUser }, fetchImpl = fetch) {
  const p = PROVIDERS[id];
  const body = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: redirectUri,
    client_id: p.id(env), client_secret: await p.secret(env),
  });
  const response = await fetchImpl(p.token, {
    method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
  });
  const tokens = await response.json().catch(() => null);
  if (!response.ok || !tokens) {
    console.error(`oauth ${id} token exchange failed`, response.status, tokens && (tokens.error_description || tokens.error));
    throw new Error(`${p.name} did not accept the sign-in.`);
  }

  if (id === 'discord') {
    const me = await fetchImpl('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    const user = await me.json().catch(() => null);
    if (!me.ok || !user || !user.id) throw new Error('Discord did not return your profile.');
    return { subject: String(user.id), email: user.email || '', emailVerified: user.verified === true, name: user.global_name || user.username || '' };
  }

  const claims = decodeJwt(tokens.id_token);
  if (!claims || !claims.sub) throw new Error(`${p.name} did not return your identity.`);
  if (claims.aud !== p.id(env) && !(Array.isArray(claims.aud) && claims.aud.includes(p.id(env)))) throw new Error(`${p.name} answered for another app.`);
  if (claims.nonce && claims.nonce !== nonce) throw new Error('That sign-in was not started here.');
  let name = claims.name || '';
  if (id === 'apple' && appleUser) {
    // Apple sends the name once, on the first sign-in only, beside the code.
    try { const u = JSON.parse(appleUser).name || {}; name = [u.firstName, u.lastName].filter(Boolean).join(' '); } catch (_) { /* no name */ }
  }
  return {
    subject: String(claims.sub),
    email: claims.email || '',
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name,
  };
}

/** Apple's client secret is a short-lived ES256 JWT signed with the .p8 key. */
async function appleClientSecret(env) {
  const pem = String(env.APPLE_PRIVATE_KEY).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const enc = value => b64url(new TextEncoder().encode(JSON.stringify(value)));
  const head = enc({ alg: 'ES256', kid: env.APPLE_KEY_ID });
  const body = enc({ iss: env.APPLE_TEAM_ID, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: env.APPLE_CLIENT_ID });
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(signature)}`;
}

/** A free username from a display name or an email, e.g. "Jamie Rivers" -> "JamieRivers". */
export function usernameBase(name, email) {
  let base = String(name || '').normalize('NFKD').replace(/[^A-Za-z0-9._-]/g, '');
  if (base.length < 3) base = String(email || '').split('@')[0].replace(/[^A-Za-z0-9._-]/g, '');
  base = base.replace(/^[^A-Za-z0-9]+/, '').slice(0, 18);
  if (base.length < 3 || /^[0-9]+$/.test(base)) base = `Pilot${base}`.slice(0, 18);
  return base;
}
