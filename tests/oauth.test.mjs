import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeUrl, decodeJwt, exchangeCode, readyProviders, usernameBase } from '../relay/worker/src/oauth.js';

const env = { GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsec', DISCORD_CLIENT_ID: 'did', DISCORD_CLIENT_SECRET: 'dsec' };
const jwt = claims => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const answer = body => ({ ok: true, json: async () => body });

test('only providers with credentials are offered', () => {
  assert.deepEqual(readyProviders(env), ['google', 'discord']);
  assert.deepEqual(readyProviders({}), []);
});

test('the authorize link carries the state, nonce and redirect', () => {
  const url = new URL(authorizeUrl('google', env, { redirectUri: 'https://x.test/cb', state: 'S', nonce: 'N' }));
  assert.equal(url.host, 'accounts.google.com');
  assert.equal(url.searchParams.get('state'), 'S');
  assert.equal(url.searchParams.get('nonce'), 'N');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://x.test/cb');
});

test('a Google answer becomes an identity, and a foreign audience or nonce is refused', async () => {
  const ok = { sub: '42', aud: 'gid', nonce: 'N', email: 'a@b.co', email_verified: true, name: 'Jamie Rivers' };
  const who = await exchangeCode('google', env, { code: 'c', redirectUri: 'r', nonce: 'N' }, async () => answer({ id_token: jwt(ok) }));
  assert.deepEqual(who, { subject: '42', email: 'a@b.co', emailVerified: true, name: 'Jamie Rivers' });
  await assert.rejects(exchangeCode('google', env, { code: 'c', redirectUri: 'r', nonce: 'N' }, async () => answer({ id_token: jwt({ ...ok, aud: 'other' }) })));
  await assert.rejects(exchangeCode('google', env, { code: 'c', redirectUri: 'r', nonce: 'N' }, async () => answer({ id_token: jwt({ ...ok, nonce: 'Z' }) })));
});

test('Discord reports whether the address is verified', async () => {
  const calls = [];
  const who = await exchangeCode('discord', env, { code: 'c', redirectUri: 'r' }, async url => {
    calls.push(url);
    return calls.length === 1 ? answer({ access_token: 't' }) : answer({ id: '7', email: 'p@q.co', verified: false, username: 'pilot' });
  });
  assert.equal(who.emailVerified, false);
  assert.equal(who.subject, '7');
});

test('usernames come from the name, then the email, and are valid', () => {
  assert.equal(usernameBase('Jamie Rivers', 'x@y.z'), 'JamieRivers');
  assert.equal(usernameBase('李', 'ace.pilot@y.z'), 'ace.pilot');
  assert.equal(usernameBase('', '12@y.z'), 'Pilot12');
  assert.equal(decodeJwt('nope'), null);
});

test('credentials pasted with a trailing newline are trimmed before use', async () => {
  let sent;
  const nl = String.fromCharCode(13, 10);
  await exchangeCode('discord', { DISCORD_CLIENT_ID: 'id' + nl, DISCORD_CLIENT_SECRET: 'sec' + nl }, { code: 'c', redirectUri: 'r' }, async (url, init) => {
    if (init && init.body) sent = new URLSearchParams(String(init.body));
    return answer(url.includes('@me') ? { id: '1', username: 'u' } : { access_token: 't' });
  });
  assert.equal(sent.get('client_secret'), 'sec');
  assert.equal(sent.get('client_id'), 'id');
});
