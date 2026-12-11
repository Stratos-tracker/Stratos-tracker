// Sunrise, sunset and sun elevation for a point and a day, from the NOAA solar
// equations (good to about a minute away from the poles). Pure: no clock, no DOM.
const RAD = Math.PI / 180;

function julian(ms) { return ms / 86400000 + 2440587.5; }

// Declination (deg) and equation of time (min) for a Julian day.
function solar(jd) {
  const t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * m * RAD) * (0.019993 - 0.000101 * t) + Math.sin(3 * m * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(omega * RAD);
  const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD)) / RAD;
  const y = Math.tan(eps * RAD / 2) ** 2;
  const eqt = 4 / RAD * (y * Math.sin(2 * l0 * RAD) - 2 * e * Math.sin(m * RAD)
    + 4 * e * y * Math.sin(m * RAD) * Math.cos(2 * l0 * RAD)
    - 0.5 * y * y * Math.sin(4 * l0 * RAD) - 1.25 * e * e * Math.sin(2 * m * RAD));
  return { decl, eqt };
}

/** Sun elevation in degrees above the horizon at `ms` (epoch ms) over lat/lon. */
export function sunElevation(ms, lat, lon) {
  const { decl, eqt } = solar(julian(ms));
  const d = new Date(ms);
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  const ha = ((minutes + eqt + 4 * lon) / 4 - 180) * RAD;
  const s = Math.sin(lat * RAD) * Math.sin(decl * RAD) + Math.cos(lat * RAD) * Math.cos(decl * RAD) * Math.cos(ha);
  return Math.asin(Math.max(-1, Math.min(1, s))) / RAD;
}

/**
 * Sunrise and sunset (epoch ms) on the UTC day of `ms` at lat/lon.
 * `polar` is 'day' or 'night' when the sun never sets or never rises that day.
 */
export function sunTimes(ms, lat, lon) {
  const day = Math.floor(ms / 86400000) * 86400000;
  const noonGuess = day + (720 - 4 * lon) * 60000;
  const { decl, eqt } = solar(julian(noonGuess));
  const noon = day + (720 - 4 * lon - eqt) * 60000;
  const cosH = (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(decl * RAD)) / (Math.cos(lat * RAD) * Math.cos(decl * RAD));
  if (cosH > 1) return { rise: null, set: null, noon, polar: 'night' };
  if (cosH < -1) return { rise: null, set: null, noon, polar: 'day' };
  const half = Math.acos(cosH) / RAD * 4 * 60000;
  return { rise: noon - half, set: noon + half, noon, polar: null };
}
