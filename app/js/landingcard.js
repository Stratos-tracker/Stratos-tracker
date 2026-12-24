/* A picture of one landing to post: the rate, the runway with the touchdown point, the
 * route and the website's address. It is drawn on this device and goes nowhere until the
 * pilot shares it. The callsign and registration are left out on purpose.
 */
import { LANDING_GRADES, landingOfFlight } from './lib/landing.js';

const W = 1200, H = 675, PAD = 64;
const INK = '#f1f2f3', SOFT = '#a5abb2', MARK = '#e58ae0';
const TONE = { good: '#6fce93', warn: '#f2b544', bad: '#ff8a80' };
// Inside the file, because a picture read from disk would stop the desktop app exporting the canvas.
const WING = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAABCBAMAAABtMMNHAAAAMFBMVEXx8vPx8vPx8vPx8vPx8vPx8vPx8vPx8vMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD+gIYvAAAAEHRSTlMA/S9OsNFwjwAAAAAAAAAAg/0SbAAAAylJREFUeNqlVktPE1EYPXOnFLBCOySYgI8iBU2MSUGgxIQE2wqJERCiMdGFWIw/QAz/wz8gsibB18KNkNad0TLMxk3V2o0PSgsNujAEWhftPG7nzsydeld3vt5zer7H/e4n4H9WKPpbaBzdO5FNQ2yUgDzMpgEg3BABGfanqzvvNnGPjiz5P9fwuAa3Cs7NPDWSFd0RhKLFFGUIKi4ITGgg+hy8BL0TGcVkFAsARK6UdWQ//TLb770HhwI9ZfWrKQ9HAms04PHlYO8C6V84If+w/Hm6GlLBOuFfU3bi5p/AhiA0Z4/W8SyC0NW8Axqe6yuwIFBvme3ydulFQRNE/M5oxNuXDV9GgtHulCN4v1jMURYDQeKlvd8xf1o2m3WC/oI1djxUSGbZv2kEXp8FOBxOyjbCBDsHzB5bE9QL8MSC67s5jquqEgwaDsdDhY0cb59RCST1nwdPb8kAeqlTkvFjk0XgadO0jzkVQ5g6ULvOwb+qoewovoVqTrV3oYe/NTfRzbFKQBR+grusIDYf48Z7t8FQUOYXcIeZxkHutJMiWAqu8OLFNnYhSZx4z0lTtAk4nycAEM34qgK9DsUbSQiBioAhIXCkQFo3nh3J5CzuwtmSLjKxSp8iPUJgSAhsguQVy8v0aIXqAsG1HH9aRQDoogDfto7G/D/dXGexnUE8zylDoGJIrUnfMieBIYZ1aU+syzwxSFjdxbJcmrq8V3JU4FCHkR2Hts6KYV17t0msQNXhg0zKdp5hx0Dvh5XKmzMXmENNucUqEgSY1b/k25m3HTdZx+xcoGLobc2BLJhm0qBiTVD3qImnFICM0KNCbM0mC03HmfNPxKdYNlI6BheB+Nxe57BqOXy1CAAfkppJbLVNclSqRm1Y0lZcnRWXJEnqfGxficRfnXmB83nNOrGqjnwBOEwIQnObNtr0FalkcPb57ilt/6VP2x78GeAliBna2cdb2vbo+4C7AcM8KXmml7kU0J/P7mvbwxeLDSgAGTcU7aUN1wpQfmfwXZ51rwAQZ/RrIOzyvQvUqmQn1RrwFty7AODgdc2LkW004gIAjLYHsL8j82ThHzzMxxLq3XDoAAAAAElFTkSuQmCC';

/** What the picture says, or null when the flight has no landing rate. */
export function landingFacts(flight) {
  const landing = landingOfFlight(flight);
  if (!landing || landing.vsFpm == null || !Number.isFinite(Number(landing.vsFpm))) return null;
  const grade = LANDING_GRADES[landing.classification && landing.classification.key];
  const { id = '', threshold, farEnd = '', lengthFt, distanceFromThresholdFt } = landing.runway || {};
  const at = Number(distanceFromThresholdFt), length = Number(lengthFt);
  return {
    rate: String(Math.round(landing.vsFpm)).replace('-', '\u2212'),
    grade: grade && grade.tone !== 'muted' ? grade : null,
    speed: landing.gsKt != null ? `${Math.round(landing.gsKt)} kt at touchdown` : '',
    route: [flight.depAirport, flight.arrAirport].filter(Boolean).join(' to '),
    detail: [flight.aircraft, flight.startTime && new Date(flight.startTime).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })].filter(Boolean).join(', '),
    runway: (threshold || id) && distanceFromThresholdFt != null && length > 0 && at >= 0 && at <= length ? { name: threshold || id, farEnd, length, at } : null,
  };
}

function drawRunway(c, { name, farEnd, length, at }, y) {
  const x = PAD, w = W - PAD * 2, h = 84, mid = y + h / 2;
  c.fillStyle = '#24272b'; c.fillRect(x, y, w, h);
  c.fillStyle = SOFT; c.fillRect(x, y, w, 2); c.fillRect(x, y + h - 2, w, 2);
  for (const side of [0, 1]) for (let bar = 0; bar < 6; bar += 1) c.fillRect(side ? x + w - 42 : x + 10, y + 12 + bar * 10.8, 32, 5);
  c.font = '640 26px Inter, "Segoe UI", sans-serif'; c.textAlign = 'center';
  for (const [text, tx, turn] of [[name, x + 66, 1], [farEnd, x + w - 66, -1]]) {
    c.save(); c.translate(tx, mid); c.rotate(turn * Math.PI / 2); c.fillText(text, 0, 9); c.restore();
  }
  for (let dash = x + 110; dash < x + w - 130; dash += 44) c.fillRect(dash, mid - 1.5, 26, 3);
  const tx = x + w * at / length;
  c.fillStyle = MARK; c.fillRect(tx - 2, y - 18, 4, h + 18);
  c.beginPath(); c.arc(tx, mid, 11, 0, Math.PI * 2); c.fill();
  // The label stays on the picture when the touchdown is near either end.
  const label = `About ${(Math.round(at / 10) * 10).toLocaleString('en-US')} ft past the threshold of runway ${name}`;
  c.font = '560 26px Inter, "Segoe UI", sans-serif'; c.textAlign = 'left'; c.fillStyle = INK;
  c.fillText(label, Math.max(x, Math.min(tx - 2, x + w - c.measureText(label).width)), y - 30);
}

/** Draws the picture and returns it as a PNG file. */
export async function landingPicture(facts) {
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const c = canvas.getContext('2d');
  const face = (weight, size) => `${weight} ${size}px Inter, "Segoe UI", sans-serif`;
  await document.fonts.load(face(680, 168)).catch(() => {});
  const wing = new Image(); wing.src = WING; await wing.decode();
  const say = (text, x, y, font, color, align = 'left') => { c.font = font; c.fillStyle = color; c.textAlign = align; c.fillText(text, x, y, W - PAD * 2); return c.measureText(text).width; };

  c.fillStyle = '#101113'; c.fillRect(0, 0, W, H);
  say(facts.route, PAD, 100, face(640, 44), INK);
  say(facts.detail, PAD, 142, face(420, 26), SOFT);
  const y = facts.runway ? 330 : 400;
  const wide = say(facts.rate, PAD - 8, y, face(680, 168), INK);
  say('fpm', PAD + wide + 14, y, face(560, 48), SOFT);
  if (facts.grade) say(facts.grade.label, W - PAD, facts.speed ? y - 44 : y, face(640, 52), TONE[facts.grade.tone], 'right');
  say(facts.speed, W - PAD, y, face(420, 26), SOFT, 'right');
  if (facts.runway) drawRunway(c, facts.runway, 446);
  c.drawImage(wing, PAD, 596, 60, 60 * wing.height / wing.width);
  say('Stratos', PAD + 74, 622, face(640, 28), INK);
  say('stratos-tracker.com', W - PAD, 622, face(560, 28), INK, 'right');
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  return new File([blob], 'stratos-landing.png', { type: 'image/png' });
}

/** Shows the picture first, then shares it on a phone, or copies or saves it on a computer. */
export async function shareLanding(flight) {
  const facts = landingFacts(flight);
  if (!facts) return;
  const file = await landingPicture(facts);
  const url = URL.createObjectURL(file);
  const phone = matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] });
  const dialog = document.createElement('dialog');
  dialog.className = 'shell-dialog shell-dialog--wide';
  dialog.setAttribute('aria-label', 'Share landing');
  dialog.innerHTML = `<img src="${url}" width="${W}" height="${H}" alt="">
    <p role="status">${phone ? '' : 'Copy it into Discord or a post, or save it.'}</p>
    <div class="shell-dialog-row">${phone ? '<button type="button" class="s-btn s-btn--primary" data-do="share">Share picture</button>'
    : `<button type="button" class="s-btn s-btn--primary" data-do="copy">Copy picture</button><a class="s-btn" href="${url}" download="${file.name}">Save picture</a>`}
      <button type="button" class="s-btn" data-do="close">Close</button></div>`;
  dialog.querySelector('img').alt = [`Landing at ${facts.rate} feet per minute`, facts.grade && facts.grade.label, facts.route, facts.runway && `runway ${facts.runway.name}`].filter(Boolean).join(', ');
  const status = dialog.querySelector('[role="status"]');
  dialog.addEventListener('click', async event => {
    const act = event.target.closest('[data-do]')?.dataset.do;
    if (act === 'close') dialog.close();
    try {
      if (act === 'share') await navigator.share({ files: [file] });
      if (act === 'copy') { await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]); status.textContent = 'Copied. Paste it into Discord or a post.'; }
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = act === 'copy' ? 'Copying did not work here. Save the picture instead.' : 'Sharing did not work here. Hold your finger on the picture to save it.';
    }
  });
  dialog.addEventListener('close', () => { dialog.remove(); URL.revokeObjectURL(url); });
  document.body.appendChild(dialog);
  dialog.showModal();
}
