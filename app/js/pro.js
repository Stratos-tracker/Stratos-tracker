/* Stratos Pro: who has it, what it unlocks, and the upgrade card shown in place
 * of a Pro feature. Pro status comes from the signed-in account (set by Stripe's
 * webhooks on the account server); it is never decided on the client alone. */

import { savedUser, session, request } from './account/api.js';

/** EFB apps that need Pro. */
export const PRO_APPS = new Set(['routes', 'performance', 'weightbalance', 'fuel', 'cabin', 'tools', 'online']);
export const PRICES = { monthly: '$4.99', yearly: '$39.99' };

export const isPro = (user = savedUser()) => Boolean(user && Number(user.proUntil) > Date.now());
/** Pro features need a subscription. Set false to make them free for everyone again. */
export const PRO_LOCKED = true;
// App Store rule 3.1.1: the iPhone app cannot point to the website to buy Pro, so it keeps Pro open until it sells Pro itself.
const IN_IOS_APP = typeof navigator !== 'undefined' && /StratosApp\/iOS/.test(navigator.userAgent || '');
/** Whether this pilot can use Pro features right now. */
export const hasPro = () => !PRO_LOCKED || IN_IOS_APP || isPro();
export const needsPro = app => Boolean(app && PRO_APPS.has(app.id));

/** Refreshes the cached account (and so Pro status) in the background. */
export async function refreshPro() { try { await session(); } catch (_) { /* offline: keep the cached state */ } return isPro(); }

export async function startCheckout(plan) {
  const { url } = await request('/api/billing/checkout', { method: 'POST', body: { plan } });
  location.href = url;
}
export async function openPortal() {
  const { url } = await request('/api/billing/portal', { method: 'POST' });
  location.href = url;
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Early supporters (accounts from before Pro) get 25% off for a year. Only their checkout takes the code. */
export const earlyOffer = (user = savedUser(), now = Date.now()) => Boolean(user && user.earlySupporter && !IN_IOS_APP && !isPro(user) && now < Date.UTC(2027, 0, 16, 5));

const OFFER_ANSWERED = 'stratos.earlyOffer';
/** Tells an early supporter about the discount, until they press either button once. */
export async function showEarlyOffer() {
  let answered = true;
  try { answered = localStorage.getItem(OFFER_ANSWERED); } catch (_) { /* no storage: it would come back on every page */ }
  if (answered || !savedUser()) return;
  // Older saved accounts do not carry the mark: ask the server once.
  if (savedUser().earlySupporter === undefined) await refreshPro();
  if (!earlyOffer() || document.querySelector('.pro-offer, .su-backdrop, .su-toast')) return;
  const note = document.createElement('section');
  note.className = 'pro-offer';
  note.setAttribute('aria-label', 'Stratos Pro offer');
  note.innerHTML = `<p><b>25% off your first year of Stratos Pro</b>You had Stratos before Pro. Use code <b class="code">EARLYPILOT</b> by January 15. For the first 100 pilots.</p>
    <a href="pro.html">See Pro</a><button type="button">No thanks</button>`;
  note.addEventListener('click', event => {
    if (!event.target.closest('a, button')) return;
    try { localStorage.setItem(OFFER_ANSWERED, '1'); } catch (_) { /* private mode */ }
    note.remove();
  });
  document.body.appendChild(note);
}

/** Off sale until Stratos comes with voices: without the pilot's own it plays nothing. People who already have Pro keep it. */
export const offSale = (id, pro = hasPro()) => id === 'cabin' && !pro;
/** What each locked app does, and what its picture (images/pro/<id>.webp) shows. */
export const PREVIEWS = {
  performance: ['Takeoff and landing speeds, flaps and thrust for your weight, runway and weather, drawn on the runway.', 'A320neo leaving LaGuardia on runway 13'],
  routes: ['Real airline flights to fly, by airport, airline, aircraft or flight time.', 'British Airways A320 flights from Heathrow'],
  weightbalance: ['Zero fuel, takeoff and landing weight from your plan or your own figures, each checked against its limit.', 'An A320neo inside its limits'],
  fuel: ['Trip, contingency, alternate and reserve fuel for your route, added up to the block fuel.', 'Fuel for an A320neo'],
  tools: ['Top of descent, holding entries, crosswind, unit conversion and timers.', 'Planning a descent'],
  online: ['The VATSIM controllers at your airports, and the radio calls for each part of the flight.', 'Radio calls from Seattle to Portland'],
};
/** The card shown instead of a Pro app. */
export function proGateHtml({ id, name }) {
  const [what, example] = PREVIEWS[id];
  return `<div class="pro-gate">
    <figure><img src="images/pro/${id}.webp" width="1200" height="750" alt="${esc(name)} in Stratos: ${esc(example)}"><figcaption>${esc(example)}</figcaption></figure>
    <h2>${esc(name)} is part of Stratos Pro</h2>
    <p>${what}</p>
    ${earlyOffer() ? '<p>You had Stratos before Pro, so code <b>EARLYPILOT</b> takes 25% off your first year.</p>' : ''}
    <a class="pro-btn" href="pro.html">See Stratos Pro</a>
    <span class="pro-note">${PRICES.monthly} a month or ${PRICES.yearly} a year. Tracking, the map, the logbook, charts and briefing stay free.</span>
  </div>`;
}
