/* Flight moments worth a notification (Stratos Pro), worked out from the live
 * snapshots alone: top of descent, 10,000 ft on the way down, and the landing
 * with its rate. `memo` is one object kept per viewer; each moment fires once a flight.
 * shortcut: no gear-down alert, the live snapshot carries no gear state; add it when the bridge sends one. */

export function flightAlerts(memo, snapshot) {
  const out = [];
  if (!snapshot || !snapshot.telemetry) return out;
  const t = snapshot.telemetry, r = snapshot.route || {};
  const alt = Number(t.alt), vs = Number(t.vs);
  const airborne = !snapshot.onGround;
  const flight = (snapshot.callsign || 'Your flight') + (r.dep && r.dest ? ` ${r.dep}→${r.dest}` : '');

  if (snapshot.flightId && memo.flightId !== snapshot.flightId) {
    Object.assign(memo, { flightId: snapshot.flightId, maxAlt: 0, sinking: 0, tod: false, ten: false, landed: false, lastVs: null, wasAirborne: null });
  }
  if (!Number.isFinite(alt)) return out;
  memo.maxAlt = Math.max(memo.maxAlt || 0, alt);

  if (airborne) {
    // Sinking for a few frames, well below the highest level flown: the descent has begun.
    memo.sinking = Number.isFinite(vs) && vs < -800 ? (memo.sinking || 0) + 1 : 0;
    if (!memo.tod && memo.maxAlt >= 10000 && alt < memo.maxAlt - 1000 && memo.sinking >= 3) {
      memo.tod = true;
      out.push({ id: 3, title: 'Top of descent', body: `${flight} has started down from FL${Math.round(memo.maxAlt / 100)}.` });
    }
    if (memo.tod && !memo.ten && alt <= 10000) {
      memo.ten = true;
      out.push({ id: 4, title: 'Passing 10,000 ft', body: `${flight} is below 10,000 ft${r.dest ? `, inbound ${r.dest}` : ''}.` });
    }
    memo.lastVs = Number.isFinite(vs) ? vs : memo.lastVs;
  } else if (memo.wasAirborne && !memo.landed && memo.maxAlt >= 1000) {
    memo.landed = true;
    // The last airborne sample, one second before touchdown: close to the real rate, not exact.
    const rate = Number.isFinite(memo.lastVs) ? ` at about ${Math.round(memo.lastVs / 10) * 10} fpm` : '';
    out.push({ id: 5, title: 'Landed', body: `${flight} touched down${r.dest ? ` at ${r.dest}` : ''}${rate}.` });
  }
  memo.wasAirborne = airborne;
  return out;
}
