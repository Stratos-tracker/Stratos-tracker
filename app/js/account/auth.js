/* Sign in, sign up, forgot, reset and verify.
 *
 * One module serves all five pages; the page names itself with
 * <body data-auth="login">. Every form talks to the real account service —
 * there is no offline pretend-login path anywhere in this file.
 */

import * as api from './api.js';
import {
  $, $$, showAlert, hideAlert, setBusy, carryNext, safeNext, sitePath, guard, goTo,
  passwordScore, strengthLabel,
} from './ui.js';

const page = document.body.dataset.auth || '';
const errorBox = $('#auth-error');
const okBox = $('#auth-ok');
const continueLink = $('#auth-continue');
const form = $('#auth-form');
const submit = $('#submit');


function fail(message) {
  if (errorBox) showAlert(errorBox, 'bad', message);
  if (okBox) hideAlert(okBox);
  if (errorBox) errorBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function succeed(message, link) {
  if (okBox) showAlert(okBox, 'ok', message, link);
  if (errorBox) hideAlert(errorBox);
  if (okBox) okBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Success with no way back into the form: the account exists, so go forward. */
function finish(message, link, { label = 'Continue to my dashboard', href = 'account.html' } = {}) {
  succeed(message, link);
  if (form) form.querySelectorAll('input, button').forEach(node => { node.disabled = true; });
  if (submit) submit.textContent = 'Done';
  if (continueLink) {
    continueLink.href = href;
    continueLink.textContent = label;
    continueLink.hidden = false;
  }
}

const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || '').trim());

for (const button of $$('[data-toggle-password]')) {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.togglePassword);
    if (!input) return;
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    button.textContent = reveal ? 'Hide' : 'Show';
    button.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
    input.focus();
  });
}

const strengthBox = $('#strength');
const passwordInput = $('#password');
if (strengthBox && passwordInput) {
  const label = $('#strength-label');
  passwordInput.addEventListener('input', () => {
    const score = passwordScore(passwordInput.value);
    strengthBox.dataset.score = String(score);
    if (label) label.textContent = passwordInput.value ? strengthLabel(score) : 'At least 10 characters';
  });
}

function readPasswordPair() {
  const first = String(passwordInput?.value || '');
  const second = String($('#password2')?.value ?? first);
  // The service requires 10; saying 8 here would promise something it refuses.
  if (first.length < 10) return { error: 'Use at least 10 characters for your password.' };
  if (second !== first) return { error: 'The two passwords do not match.' };
  return { password: first };
}

async function signIn() {
  await guard({ signedIn: false, next: safeNext('index.html') });
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.busy === '1') return;
    const identifier = String($('#email')?.value || '').trim();
    const password = String(passwordInput?.value || '');
    if (!identifier) return fail('Enter your email or username.');
    if (identifier.includes('@') && !validEmail(identifier)) return fail('Enter a valid email address.');
    if (!identifier.includes('@') && identifier.length < 2) return fail('Enter your username.');
    if (!password) return fail('Enter your password.');

    form.dataset.busy = '1';
    hideAlert(errorBox);
    setBusy(submit, true, 'Signing in…');
    try {
      const remember = Boolean($('#remember')?.checked);
      const result = await api.login({ identifier, password, remember });
      const name = result?.user?.username ? `, ${result.user.username}` : '';
      succeed(`Signed in${name}. Opening the map…`);
      goTo(safeNext('index.html'));
    } catch (error) {
      fail(error.message);
      if (passwordInput) { passwordInput.value = ''; passwordInput.focus(); }
    } finally {
      form.dataset.busy = '';
      setBusy(submit, false);
    }
  });
}

async function signUp() {
  const share = $('#share'), shareNote = $('#share-note');
  if (share && shareNote) {
    const sync = () => { shareNote.hidden = share.checked; };
    share.addEventListener('change', sync);
    sync();
  }
  await guard({ signedIn: false, next: safeNext('index.html') });
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.busy === '1') return;
    const name = String($('#name')?.value || '').trim();
    const accepted = Boolean($('#accept')?.checked);
    const username = String($('#username')?.value || '').trim();
    const email = String($('#email')?.value || '').trim();

    if (name.length < 2) return fail('Enter your full name.');
    if (username.length < 3) return fail('Choose a username of at least 3 characters.');
    if (!validEmail(email)) return fail('Enter a valid email address.');
    if (!accepted) return fail('Accept the Terms of Service and Privacy Policy to create your account.');
    const pair = readPasswordPair();
    if (pair.error) return fail(pair.error);

    form.dataset.busy = '1';
    hideAlert(errorBox);
    setBusy(submit, true, 'Creating account…');
    try {
      const result = await api.signup({
        name, email, password: pair.password, username, acceptedTerms: accepted,
        publicLive: Boolean($('#share')?.checked), remember: true,
      });
      const sent = result?.verification?.sent;
      // The service returns a session with the new account, so registration is a
      // sign-in: go to the map instead of asking for the password a second time.
      succeed(`${sent ? 'A confirmation link is on its way. ' : ''}Welcome aboard, ${name.split(/\s+/)[0]}. Opening your map…`);
      setTimeout(() => goTo(safeNext('index.html')), 800);
    } catch (error) {
      fail(error.message);
    } finally {
      form.dataset.busy = '';
      setBusy(submit, false);
    }
  });
}

function forgot() {
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.busy === '1') return;
    const email = String($('#email')?.value || '').trim();
    if (!validEmail(email)) return fail('Enter the email address on your account.');

    form.dataset.busy = '1';
    hideAlert(errorBox);
    setBusy(submit, true, 'Sending…');
    try {
      const result = await api.forgotPassword(email);
      const message = result?.sent
        ? 'If that address has an account, a reset link is on its way. It works once and expires in an hour.'
        : 'If that address has an account, a reset link would be sent. Email delivery is not configured here, so the link is below.';
      finish(message, result?.devLink, { label: 'Back to sign in', href: 'login.html' });
    } catch (error) {
      fail(error.message);
    } finally {
      form.dataset.busy = '';
      setBusy(submit, false);
    }
  });
}

function reset() {
  const token = new URLSearchParams(location.search).get('token') || '';
  if (!token) {
    fail('This reset link is incomplete. Request a new one from the forgot-password page.');
    if (form) form.hidden = true;
    return;
  }
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.busy === '1') return;
    const pair = readPasswordPair();
    if (pair.error) return fail(pair.error);

    form.dataset.busy = '1';
    hideAlert(errorBox);
    setBusy(submit, true, 'Saving…');
    try {
      await api.resetPassword({ token, password: pair.password });
      finish('Your password is changed and every other device is signed out.', null);
    } catch (error) {
      fail(error.message);
    } finally {
      form.dataset.busy = '';
      setBusy(submit, false);
    }
  });
}

async function verify() {
  const token = new URLSearchParams(location.search).get('token') || '';
  const box = $('#verify-state');
  if (!box) return;
  if (!token) {
    box.replaceChildren();
    const head = document.createElement('h1');
    head.textContent = 'This link is incomplete';
    const text = document.createElement('p');
    text.textContent = 'The confirmation link is missing its token. Sign in and resend the email from your dashboard.';
    const link = document.createElement('a');
    link.className = 'btn btn--primary btn--wide';
    link.href = 'login.html';
    link.textContent = 'Go to sign in';
    box.append(head, text, link);
    return;
  }
  try {
    const result = await api.verifyEmail(token);
    const address = result?.user?.email ? ` ${result.user.email}` : '';
    box.replaceChildren();
    const head = document.createElement('h1');
    head.textContent = 'Address confirmed';
    const text = document.createElement('p');
    text.textContent = `Thanks.${address || ' Your address'} is now a verified Stratos address.`;
    const link = document.createElement('a');
    link.className = 'btn btn--primary btn--wide';
    link.href = api.savedToken() ? 'account.html' : 'login.html';
    link.textContent = api.savedToken() ? 'Open my dashboard' : 'Sign in';
    box.append(head, text, link);
  } catch (error) {
    box.replaceChildren();
    const head = document.createElement('h1');
    head.textContent = 'That link did not work';
    const text = document.createElement('p');
    text.textContent = error.message;
    const link = document.createElement('a');
    link.className = 'btn btn--ghost btn--wide';
    link.href = 'login.html';
    link.textContent = 'Sign in and resend';
    box.append(head, text, link);
  }
}

const SOCIAL_ICONS = {
  google: '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>',
  apple: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.37 12.6c-.02-2.2 1.8-3.27 1.88-3.32-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.87-.76-1.47.02-2.83.86-3.59 2.18-1.53 2.66-.39 6.6 1.1 8.76.73 1.05 1.6 2.24 2.74 2.2 1.1-.05 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.4 1.2-2.46-.03-.01-2.3-.88-2.3-3.52zM14.2 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.64-1.05 1.68-.92 2.67.97.08 1.96-.49 2.56-1.22z"/></svg>',
  discord: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#5865F2" d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.6 1.25a18.3 18.3 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.7 19.7 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-2a.08.08 0 0 0-.04-.1 13.1 13.1 0 0 1-1.87-.9.08.08 0 0 1-.01-.13l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.8 8.18 1.8 12.07 0a.07.07 0 0 1 .08.01l.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.9a.08.08 0 0 0-.04.1c.36.7.77 1.37 1.23 2a.08.08 0 0 0 .08.03 19.8 19.8 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03zM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42zm7.97 0c-1.18 0-2.15-1.08-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.22 0 2.18 1.1 2.16 2.42 0 1.34-.94 2.42-2.16 2.42z"/></svg>',
};

/** Google, Apple and Discord buttons, for the providers the service has set up. */
async function socialButtons() {
  const box = $('#auth-social'), list = $('#auth-social-list');
  // The desktop app's window is refused by Google's sign-in page; it keeps email sign-in.
  if (!box || !list || location.protocol === 'file:') return;
  let providers = [];
  try { providers = (await api.authProviders()).providers || []; } catch (_) { return; }
  if (!providers.length) return;
  for (const { id, name } of providers) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn btn--wide auth-social__btn auth-social__btn--${id}`;
    button.innerHTML = `${SOCIAL_ICONS[id] || ''}<span>Continue with ${name}</span>`;
    button.addEventListener('click', () => {
      const next = safeNext('index.html');
      // The relay only carries a plain page name, so this tab keeps the full destination.
      try { sessionStorage.setItem(NEXT_KEY, next); } catch (_) { /* private mode */ }
      const params = { intent: page === 'signup' ? 'signup' : 'login', next };
      if (page === 'signup') {
        if (!$('#accept')?.checked) return fail(`Accept the Terms of Service and Privacy Policy, then continue with ${name}.`);
        params.terms = '1';
        params.share = $('#share')?.checked ? '1' : '0';
      } else {
        params.remember = $('#remember')?.checked === false ? '0' : '1';
      }
      // In the iPhone app the provider opens in the system sheet and hands back to the app.
      if (window.StratosNative) window.StratosNative.openAuth(api.oauthStartUrl(id, { ...params, app: 'ios' }));
      else location.href = api.oauthStartUrl(id, params);
    });
    list.append(button);
  }
  box.hidden = false;
}

const NEXT_KEY = 'stratos.auth.next';

/** Back from a provider: finish the sign-in, or show why it did not work. */
async function socialReturn() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (!hash.has('oauth') && !hash.has('oauth_error')) return false;
  history.replaceState(null, '', location.pathname + location.search);
  if (hash.get('oauth_error')) { fail(hash.get('oauth_error')); return false; }
  try {
    const result = await api.exchangeHandoff(hash.get('oauth'), { remember: hash.get('remember') !== '0' });
    succeed(`Signed in${result?.user?.username ? `, ${result.user.username}` : ''}. Opening the map…`);
    let kept = '';
    try { kept = sessionStorage.getItem(NEXT_KEY); sessionStorage.removeItem(NEXT_KEY); } catch (_) { /* private mode */ }
    goTo(sitePath(kept || hash.get('next')));
    return true;
  } catch (error) {
    fail(error.message);
    return false;
  }
}

const pages = { login: signIn, signup: signUp, forgot, reset, verify };
const start = pages[page];
carryNext();
if (page === 'login' || page === 'signup') {
  socialReturn().then(done => { if (!done) { socialButtons(); if (start) start(); } });
} else if (start) start();

export { page };
