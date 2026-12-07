/* Stratos Pro: who has it, what it unlocks, and the upgrade card shown in place
 * of a Pro feature. Pro status comes from the signed-in account (set by Stripe's
 * webhooks on the account server); it is never decided on the client alone. */

import { savedUser, session, request } from './account/api.js';

/** EFB apps that need Pro. Every App Store app needs it too (app.store). */
export const PRO_APPS = new Set(['routes', 'performance', 'weightbalance', 'fuel', 'cabin']);
export const PRICES = { monthly: '$4.99', yearly: '$34.99' };

export const isPro = (user = savedUser()) => Boolean(user && Number(user.proUntil) > Date.now());
/** Payments are not open yet, so Pro features are free for everyone. Set true to lock them again. */
export const PRO_LOCKED = false;
/** Whether this pilot can use Pro features right now. */
export const hasPro = () => !PRO_LOCKED || isPro();
export const needsPro = app => Boolean(app && (app.store || PRO_APPS.has(app.id)));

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
/** The card shown instead of a Pro feature. `base` is the path to the app folder. */
export function proGateHtml(feature, base = '') {
  return `<div class="pro-gate">
    <span class="pro-tag">PRO</span>
    <h2>${esc(feature)} is part of Stratos Pro</h2>
    <p>Pro adds the airline-grade planning tools — Route Finder, Performance, Weight &amp; Balance, Fuel, the App Store apps and live aircraft on charts — for ${PRICES.monthly}/month or ${PRICES.yearly}/year.</p>
    <a class="pro-btn" href="${base}pro.html">See Stratos Pro</a>
    <span class="pro-note">Tracking, the map, the logbook, charts and briefing stay free.</span>
  </div>`;
}
