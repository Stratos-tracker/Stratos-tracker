/* App Store · Flight School. Ten questions a day, each with its explanation. */

import { esc } from '../common.js';

const KEY = 'stratos.store.quiz';

export const BANK = [
  ['METAR', 'In "27015G25KT", what is the gust speed?', ['25 kt', '15 kt', '27 kt', '40 kt'], 'The wind is from 270° at 15 kt, gusting to 25 kt.'],
  ['METAR', 'What does "BKN015" mean?', ['Broken cloud at 1,500 ft', 'Broken cloud at 15,000 ft', 'Few clouds at 150 ft', 'Visibility 1,500 m'], 'Cloud heights are in hundreds of feet: 015 = 1,500 ft above the airport.'],
  ['METAR', 'Which cloud amount counts as a ceiling?', ['BKN', 'FEW', 'SCT', 'NSC'], 'A ceiling is the lowest broken (BKN) or overcast (OVC) layer.'],
  ['METAR', 'What does "CAVOK" mean?', ['Visibility 10 km+, no cloud below 5,000 ft or MSA, no significant weather', 'Clouds and visibility unknown', 'Ceiling at 5,000 ft', 'Calm wind'], 'Ceiling And Visibility OK: 10 km or more, no cloud below 5,000 ft (or MSA if higher), no CB/TCU, no weather.'],
  ['METAR', 'In "M02/M05", what is the temperature?', ['−2 °C', '2 °C', '−5 °C', '5 °C'], 'M means minus: temperature −2 °C, dew point −5 °C.'],
  ['METAR', 'What does "+TSRA" report?', ['Heavy thunderstorm with rain', 'Light rain', 'Rain showers in the vicinity', 'Tropical storm'], '"+" is heavy, TS is thunderstorm, RA is rain.'],
  ['METAR', '"A2992" in a US METAR is:', ['Altimeter 29.92 inHg', 'Altitude 2,992 ft', 'QNH 992 hPa', 'Runway 29 conditions'], 'US METARs give the altimeter setting in inches of mercury.'],
  ['METAR', 'What does "VV002" mean?', ['Sky obscured, vertical visibility 200 ft', 'Visibility 200 m', 'Variable wind 2 kt', 'Two cloud layers'], 'VV is vertical visibility into an obscured sky, in hundreds of feet.'],
  ['Airspace', 'In the US, which class of airspace starts at 18,000 ft MSL?', ['Class A', 'Class B', 'Class C', 'Class E'], 'Class A runs from 18,000 ft MSL to FL600; IFR only.'],
  ['Airspace', 'What is the standard altimeter setting above the transition altitude?', ['1013.25 hPa / 29.92 inHg', 'Local QNH', 'QFE', '1000 hPa'], 'Above the transition altitude everyone flies on standard pressure, so levels are flight levels.'],
  ['Airspace', 'In the US, the speed limit below 10,000 ft MSL is:', ['250 kt IAS', '200 kt IAS', '230 kt IAS', 'No limit'], '250 kt indicated below 10,000 ft (with some exceptions).'],
  ['Airspace', 'In the US the transition altitude is:', ['18,000 ft', '5,000 ft', '10,000 ft', '3,000 ft'], 'In the US and Canada the transition altitude is 18,000 ft everywhere.'],
  ['Airspace', 'Squawk 7700 means:', ['Emergency', 'Radio failure', 'Unlawful interference', 'VFR'], '7700 emergency, 7600 radio failure, 7500 unlawful interference.'],
  ['Airspace', 'Squawk 7600 means:', ['Radio failure', 'Emergency', 'Hijack', 'Standby'], '7600 is lost communications.'],
  ['Charts', 'On a SID, what does a fly-over waypoint require?', ['Crossing the fix before turning', 'Turning before the fix', 'Holding at the fix', 'Climbing at the fix'], 'Fly-over waypoints are crossed before the turn starts; fly-by waypoints are turned before.'],
  ['Charts', 'An altitude with a line above and below it (e.g. 5000 with both bars) means:', ['Cross at exactly 5,000 ft', 'At or above 5,000 ft', 'At or below 5,000 ft', 'Expect 5,000 ft'], 'Bars above and below: at that altitude. Bar below only: at or above. Bar above only: at or below.'],
  ['Charts', 'An altitude with only a line below it means:', ['At or above', 'At or below', 'Exactly', 'Recommended'], 'The bar is the floor: you must be at or above.'],
  ['Charts', 'What does MSA on an approach chart stand for?', ['Minimum Sector Altitude', 'Maximum Safe Altitude', 'Missed Segment Approach', 'Minimum Speed Allowed'], 'Minimum Sector Altitude gives 1,000 ft obstacle clearance within 25 NM of the reference point.'],
  ['Charts', 'DA(H) on an ILS chart is:', ['The decision altitude for a precision approach', 'Distance to the airport', 'Descent angle', 'Departure altitude'], 'At DA you must see the runway environment or go around.'],
  ['Charts', 'A typical ILS glideslope angle is:', ['3°', '1°', '5°', '7°'], 'Most glideslopes are 3°, about 318 ft per nautical mile.'],
  ['Radio', 'What does "Roger" mean?', ['I have received all of your last transmission', 'I will comply', 'Yes', 'Repeat'], '"Roger" acknowledges receipt only; it is not a readback or agreement.'],
  ['Radio', 'What does "Wilco" mean?', ['I understand and will comply', 'I have received your message', 'Wait', 'Say again'], '"Wilco" = will comply.'],
  ['Radio', 'Which items must always be read back?', ['Runway, altitude, heading and speed instructions, clearances', 'Weather and traffic', 'Only frequencies', 'Nothing'], 'Clearances, runway instructions, levels, headings, speeds, squawks and frequencies are read back.'],
  ['Radio', 'How is 9 spoken on the radio?', ['Niner', 'Nine', 'Nein', 'Ninety'], '"Niner" avoids confusion with the German "nein".'],
  ['Radio', 'What does "line up and wait" mean?', ['Enter the runway and wait for takeoff clearance', 'Take off when ready', 'Hold short', 'Wait at the gate'], 'You may enter the runway but are not cleared for takeoff.'],
  ['Radio', 'What does "Mayday" signal?', ['Grave and imminent danger', 'Urgency, no immediate danger', 'Radio check', 'Fuel advisory'], 'Mayday is distress; Pan-pan is urgency.'],
  ['Aircraft', 'V1 is:', ['The takeoff decision speed', 'Rotation speed', 'Takeoff safety speed', 'Landing reference speed'], 'Above V1 the takeoff continues after an engine failure.'],
  ['Aircraft', 'V2 is:', ['Takeoff safety speed with an engine out', 'Decision speed', 'Rotation speed', 'Max flap speed'], 'V2 is the speed held in the initial engine-out climb.'],
  ['Aircraft', 'On an Airbus, "FLEX" means:', ['Reduced takeoff thrust using an assumed temperature', 'Full thrust', 'Flaps extended', 'Flexible route'], 'FLEX uses a higher assumed temperature to reduce thrust and save the engines.'],
  ['Aircraft', 'What does "Mach .78" mean?', ['78% of the local speed of sound', '780 km/h', '0.78 nm per minute', '78 kt'], 'Mach number is true airspeed relative to the local speed of sound.'],
  ['Aircraft', 'APU stands for:', ['Auxiliary Power Unit', 'Automatic Pilot Unit', 'Air Pressure Unit', 'Approach Path Unit'], 'A small turbine giving electrical power and bleed air on the ground.'],
  ['Aircraft', 'ZFW is:', ['Zero Fuel Weight', 'Zone Flight Weight', 'Zero Flap Weight', 'Zulu Fuel Weight'], 'The aircraft weight with everything loaded except usable fuel.'],
  ['Aircraft', 'TOD is:', ['Top of Descent', 'Takeoff Distance', 'Time of Departure', 'Track over Destination'], 'Where the descent starts, often planned with the 3-to-1 rule.'],
  ['Aircraft', 'By the 3-to-1 rule, descending 30,000 ft needs about:', ['90 NM', '30 NM', '60 NM', '120 NM'], '3 NM per 1,000 ft: 30 × 3 = 90 NM.'],
  ['Navigation', 'Magnetic variation 10°E: true 090° is magnetic:', ['080°', '100°', '090°', '270°'], '"East is least": subtract easterly variation from true to get magnetic.'],
  ['Navigation', 'A standard rate turn is:', ['3° per second', '1° per second', '6° per second', '10° per second'], 'A full 360° in 2 minutes.'],
  ['Navigation', 'How long is one nautical mile?', ['1,852 m', '1,609 m', '1,000 m', '6,000 ft'], 'One minute of latitude: 1,852 m or about 6,076 ft.'],
  ['Navigation', 'A standard holding pattern turns:', ['Right', 'Left', 'Either, pilot choice', 'No turns'], 'Standard holds use right turns unless the chart says left.'],
  ['Navigation', 'What does RNAV allow?', ['Flying between any points, not only beacons', 'Radar navigation only', 'Visual flight', 'Flying without a plan'], 'Area navigation lets you fly direct between waypoints defined by coordinates.'],
  ['Navigation', 'An ILS localizer gives:', ['Lateral guidance to the runway', 'Vertical guidance', 'Distance', 'Wind'], 'The localizer is lateral; the glideslope is vertical.'],
  ['METAR', 'What does "NOSIG" at the end of a METAR mean?', ['No significant change expected in the next 2 hours', 'No signal from the station', 'No significant weather now', 'Not signed by the observer'], 'NOSIG is a trend: no significant change expected within two hours.'],
  ['METAR', 'What does "BR" report?', ['Mist', 'Breeze', 'Broken cloud', 'Blowing rain'], 'BR (French brume) is mist: visibility from 1,000 m to 5,000 m.'],
  ['METAR', 'What does "FG" report?', ['Fog, visibility below 1,000 m', 'Fair weather', 'Freezing drizzle', 'Gusts'], 'Fog is reported when visibility is below 1,000 m.'],
  ['METAR', 'In "R27L/0600N", what is 0600?', ['Runway visual range 600 m', 'Wind 060°', 'Ceiling 600 ft', 'Runway length 600 m'], 'R27L/0600N: RVR on runway 27L is 600 m, no change (N).'],
  ['METAR', 'What does "VRB03KT" mean?', ['Variable wind direction at 3 kt', 'Wind from 030°', 'Visibility 3 km', 'Variable visibility'], 'VRB is used for light winds with no steady direction.'],
  ['METAR', 'What does "SHRA" report?', ['Rain showers', 'Shallow rain', 'Heavy rain', 'Rain and hail'], 'SH is showers; RA is rain.'],
  ['METAR', 'What does "TCU" mean in a cloud group?', ['Towering cumulus', 'Thunderstorm cumulus', 'Total cloud cover', 'Tropical cumulus'], 'TCU marks towering cumulus, a developing convective cloud.'],
  ['METAR', 'What does "CB" after a cloud layer mean?', ['Cumulonimbus', 'Cloud base', 'Ceiling broken', 'Cirrus'], 'CB is cumulonimbus: thunderstorm cloud.'],
  ['METAR', 'A routine METAR is normally issued:', ['Every 30 or 60 minutes', 'Once a day', 'Every 6 hours', 'Only on request'], 'Routine METARs are hourly or half-hourly; SPECIs come in between when conditions change.'],
  ['METAR', 'What is a TAF?', ['A terminal aerodrome forecast', 'A recorded observation', 'A pilot report', 'A NOTAM'], 'A TAF forecasts conditions at an aerodrome, usually for 9 to 30 hours.'],
  ['METAR', 'In a TAF, "TEMPO" means:', ['Temporary changes lasting under an hour each', 'A permanent change', 'Temperature forecast', 'The forecast is tentative'], 'TEMPO: temporary fluctuations, each under an hour and in total less than half the period.'],
  ['METAR', 'In a TAF, "BECMG" means:', ['Conditions changing gradually to a new state', 'Becoming worse only', 'A sudden change', 'Becoming calm'], 'BECMG is a lasting change that happens during the stated period.'],
  ['METAR', '"Q1013" in a METAR is:', ['QNH 1013 hPa', 'Visibility 1,013 m', 'QFE 1013', 'Runway 10/13'], 'Outside North America, QNH is reported in hectopascals with a Q.'],
  ['METAR', 'What does "NSC" indicate?', ['No significant cloud', 'Sky covered', 'Snow and cloud', 'Scattered cloud'], 'NSC is no significant cloud; SKC is sky clear.'],
  ['Airspace', 'In the US, what is needed to enter Class B airspace?', ['A clearance into Class B', 'Only a transponder', 'Two-way radio contact only', 'Nothing'], 'Class B needs an explicit clearance: "cleared into the Class Bravo".'],
  ['Airspace', 'Squawk 7500 means:', ['Unlawful interference', 'Emergency', 'Radio failure', 'VFR'], '7500 signals a hijacking.'],
  ['Airspace', 'Squawk 1200 is, in the US:', ['VFR', 'Emergency', 'IFR default', 'Radio failure'], '1200 is the US VFR code; Europe uses 7000.'],
  ['Airspace', 'In Europe the VFR squawk is usually:', ['7000', '1200', '2000', '7700'], '7000 is the standard European VFR conspicuity code.'],
  ['Airspace', 'A restricted area on a chart is marked with:', ['An R and a number', 'A P', 'A star', 'A blue circle'], 'R areas are restricted; P areas are prohibited; D areas are danger areas.'],
  ['Airspace', 'Below the transition level you fly on:', ['QNH (altitude)', 'Standard pressure (flight level)', 'QFE only', 'Radar altitude'], 'Below the transition level altitudes are referenced to QNH.'],
  ['Airspace', 'Descending, you set QNH when passing:', ['The transition level', 'The transition altitude', 'FL100', 'The FAF'], 'Climbing you set standard at the transition altitude; descending, QNH at the transition level.'],
  ['Airspace', 'RVSM airspace allows how much vertical separation?', ['1,000 ft between FL290 and FL410', '2,000 ft everywhere', '500 ft', '1,000 ft above FL410 only'], 'Reduced Vertical Separation Minima: 1,000 ft from FL290 to FL410.'],
  ['Airspace', 'Semicircular rule (IFR): an eastbound track (000–179°) flies:', ['Odd flight levels', 'Even flight levels', 'Any level', 'Only FL350'], 'East is odd (FL330, FL350); west is even (FL340, FL360).'],
  ['Charts', 'A racetrack symbol at a fix on a STAR means:', ['A published holding pattern', 'A no-fly point', 'A speed limit', 'A runway'], 'It shows a published hold at that fix.'],
  ['Charts', 'The missed approach point (MAPt) is:', ['Where you go around if you do not have the visual references', 'The final approach fix', 'The holding fix', 'The airport reference point'], 'At the MAPt without the required visual references you begin the missed approach.'],
  ['Charts', 'FAF stands for:', ['Final Approach Fix', 'First Arrival Fix', 'Fly After Fix', 'Fixed Altitude Flight'], 'The final approach fix starts the final approach segment.'],
  ['Charts', 'IAF stands for:', ['Initial Approach Fix', 'Instrument Arrival Fix', 'Intermediate Altitude Fix', 'International Airport Fix'], 'The initial approach fix starts the approach procedure.'],
  ['Charts', 'MDA on a non-precision approach is:', ['Minimum Descent Altitude', 'Maximum Descent Angle', 'Missed Descent Approach', 'Minimum Decision Altitude'], 'You may not descend below the MDA without the required visual references.'],
  ['Charts', 'An RNP approach with LNAV/VNAV minima gives:', ['Lateral and vertical guidance from GPS and baro', 'Lateral only', 'ILS guidance', 'Visual only'], 'LNAV/VNAV provides a computed glidepath down to a DA.'],
  ['Charts', 'An airport diagram shows:', ['Runways, taxiways, aprons and hot spots', 'The en-route airways', 'The SIDs', 'Weather minima'], 'It is the ground chart for taxiing.'],
  ['Charts', 'A "hot spot" on an airport diagram is:', ['A place with a history of incursions or confusion', 'A heated apron', 'A de-icing pad', 'A fuel stand'], 'Hot spots mark complex intersections where pilots must take extra care.'],
  ['Charts', 'A 3° glideslope at 140 kt groundspeed needs about:', ['740 fpm', '420 fpm', '1,200 fpm', '300 fpm'], 'Rule of thumb: groundspeed × 5 ≈ 700–750 fpm.'],
  ['Charts', 'A SID says "climb 5000, expect FL350 10 min after departure". You:', ['Climb to 5,000 ft and wait for further clearance', 'Climb straight to FL350', 'Hold at 5,000 ft for 10 minutes', 'Fly at FL350 then descend'], 'You stop at 5,000 ft; FL350 is for planning and radio failure.'],
  ['Radio', 'What does "Pan-pan" signal?', ['Urgency', 'Distress', 'Radio check', 'Request for priority taxi'], 'Pan-pan is an urgency call; Mayday is distress.'],
  ['Radio', 'What does "Affirm" mean?', ['Yes', 'I will comply', 'Repeat', 'Correct me'], 'Pilots say "affirm" for yes.'],
  ['Radio', 'What does "Negative" mean?', ['No, or that is not correct', 'Wrong frequency', 'Unable', 'Repeat'], '"Negative" means no or permission not granted.'],
  ['Radio', 'What does "Say again" mean?', ['Repeat all or part of your last transmission', 'I agree', 'Speak slower', 'Change frequency'], 'Use "say again", never "repeat", to ask for a repeat.'],
  ['Radio', 'What does "Standby" mean?', ['Wait and I will call you', 'Stop', 'Go ahead', 'Cancel'], 'Standby: wait for ATC to call back.'],
  ['Radio', 'What does "Unable" mean?', ['I cannot comply', 'I do not understand', 'Not on this frequency', 'Hold position'], '"Unable" tells ATC you cannot carry out the instruction.'],
  ['Radio', 'How is "FL350" spoken?', ['Flight level three five zero', 'Flight level three hundred fifty', 'Three fifty thousand', 'Flight three five'], 'Each digit is spoken separately.'],
  ['Radio', 'How is 118.300 spoken?', ['One one eight decimal three', 'One eighteen point three hundred', 'Eleven eight three', 'One one eight three zero zero'], 'Digits, then "decimal"; trailing zeros are usually dropped.'],
  ['Radio', 'Why tell ATC "with information Bravo"?', ['So they know you have the current ATIS', 'It is the second controller', 'It requests a runway change', 'It is a squawk code'], 'The ATIS letter confirms your information is current.'],
  ['Radio', 'What does "Hold short" mean?', ['Stop before the runway or point named', 'Hold over a fix', 'Wait at the gate', 'Slow down'], 'Do not pass the holding point.'],
  ['Aircraft', 'VR is:', ['Rotation speed', 'Reference landing speed', 'Max flap speed', 'Decision speed'], 'At VR the pilot rotates the nose up.'],
  ['Aircraft', 'VREF is:', ['The reference landing speed', 'Rotation speed', 'Cruise speed', 'The maximum speed'], 'VREF (1.23 × stall in landing configuration) plus wind additives gives the approach speed.'],
  ['Aircraft', 'VMO / MMO are:', ['Maximum operating speed / Mach', 'Minimum speeds', 'Manoeuvring speeds', 'Flap speeds'], 'Never exceed VMO or MMO in normal operations.'],
  ['Aircraft', 'MTOW is:', ['Maximum takeoff weight', 'Minimum taxi weight', 'Maximum taxi operating weight', 'Mean takeoff weight'], 'The structural limit at brake release.'],
  ['Aircraft', 'Why is landing weight limited (MLW)?', ['The structure and gear must absorb the touchdown', 'Fuel tanks are too small', 'Engines are weaker', 'It is not limited'], 'Above MLW you may need to burn or dump fuel before landing.'],
  ['Aircraft', 'The first actions of a go-around are:', ['Go-around thrust and pitch up', 'Gear up immediately', 'Flaps up fully', 'A turn'], 'Power and pitch first; then flaps one step and gear up once climbing.'],
  ['Aircraft', 'The main purpose of takeoff flaps is:', ['More lift at lower speed', 'More thrust', 'Less weight', 'Braking'], 'Flaps lower the stall speed so you can lift off sooner.'],
  ['Aircraft', 'Autobrake MAX on an airliner is armed for:', ['A rejected takeoff', 'A normal landing', 'Taxiing', 'Parking'], 'LO/MED (or 1–3) are landing settings; MAX/RTO is for a rejected takeoff.'],
  ['Aircraft', 'ECAM / EICAS shows:', ['Engine indications and crew alerts', 'The route', 'Weather radar', 'TCAS only'], 'Engine data plus warnings, cautions and system pages.'],
  ['Aircraft', 'A TCAS "Climb, climb" resolution advisory means:', ['Follow it immediately, then tell ATC', 'Ask ATC first', 'Level off', 'Turn left'], 'A TCAS RA is followed at once, even against an ATC instruction.'],
  ['Navigation', 'Distance to the horizon from 35,000 ft is about:', ['230 NM', '35 NM', '80 NM', '500 NM'], 'Roughly 1.23 × √(height in ft) NM.'],
  ['Navigation', '60-to-1 rule: 1° off over 60 NM puts you about:', ['1 NM off course', '6 NM off', '0.1 NM off', '10 NM off'], 'At 60 NM, one degree is one nautical mile.'],
  ['Navigation', 'A VOR radial is:', ['A magnetic bearing from the station', 'A bearing to the station', 'A distance', 'A frequency'], 'Radials point outbound from the VOR.'],
  ['Navigation', 'DME measures:', ['Slant distance to the station', 'Ground speed only', 'Bearing', 'Altitude'], 'DME gives slant range: overhead at altitude it shows your height in NM.'],
  ['Navigation', 'At 480 kt groundspeed, how far in 15 minutes?', ['120 NM', '48 NM', '80 NM', '240 NM'], '480 kt is 8 NM a minute; 15 × 8 = 120 NM.'],
  ['Navigation', 'True airspeed at altitude compared to indicated is:', ['Higher', 'Lower', 'The same', 'Zero'], 'Thinner air: TAS is higher, roughly +2% per 1,000 ft.'],
];

function dayKey(date = new Date()) { return date.toISOString().slice(0, 10); }
/** Ten questions not asked yet (the whole bank before any repeat), shuffled by seed. */
export function nextSet(seen = [], seed = Date.now()) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  let pool = BANK.map((_, i) => i).filter(i => !seen.includes(i));
  if (pool.length < 10) pool = BANK.map((_, i) => i);
  pool.sort(() => rnd() - 0.5);
  return pool.slice(0, 10).map(i => {
    const [topic, q, options, why] = BANK[i];
    const order = options.map((o, j) => [o, j]).sort(() => rnd() - 0.5);
    return { id: i, topic, q, options: order.map(o => o[0]), answer: order.findIndex(o => o[1] === 0), why };
  });
}

/** The day's ten questions: a deterministic shuffle by date. */
export function todaysSet(day = dayKey()) {
  let seed = [...day].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const idx = BANK.map((_, i) => i).sort(() => rnd() - 0.5);
  return idx.slice(0, 10).map(i => {
    const [topic, q, options, why] = BANK[i];
    const order = options.map((o, j) => [o, j]).sort(() => rnd() - 0.5);
    return { topic, q, options: order.map(o => o[0]), answer: order.findIndex(o => o[1] === 0), why };
  });
}

export async function mount(root) {
  const read = () => { try { return { best: 0, streak: 0, last: '', ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) { return { best: 0, streak: 0, last: '' }; } };
  let stats = read();
  const SEEN = 'stratos.store.quiz.seen';
  const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN) || '[]'); } catch (_) { return []; } };
  let set = nextSet(seen());
  let i = 0, score = 0, picked = null;

  function finish() {
    const today = dayKey();
    const yesterday = dayKey(new Date(Date.now() - 864e5));
    if (stats.last !== today) stats.streak = stats.last === yesterday ? stats.streak + 1 : 1;
    stats.last = today; stats.best = Math.max(stats.best, score);
    // Remember what was asked so the next round is all new until the bank runs out.
    let asked = [...new Set([...seen(), ...set.map(q => q.id)])];
    if (asked.length > BANK.length - 10) asked = set.map(q => q.id);
    try { localStorage.setItem(SEEN, JSON.stringify(asked)); } catch (_) { /* */ }
    try { localStorage.setItem(KEY, JSON.stringify(stats)); } catch (_) { /* */ }
  }
  function render() {
    if (i >= set.length) {
      root.innerHTML = `<div class="sa sa-quiz"><div class="e-card sa-done">
        <span class="e-label">Today's score</span><b>${score}<small>/10</small></b>
        <p>${score >= 9 ? 'Outstanding — captain material.' : score >= 7 ? 'Solid. A little more and it is perfect.' : score >= 5 ? 'Good start — the explanations are where it sticks.' : 'Tough round. The next one is all new questions!'}</p>
        <div class="sa-big small"><div><span class="e-label">Streak</span><b>${stats.streak}<small> days</small></b></div><div><span class="e-label">Best</span><b>${stats.best}<small>/10</small></b></div></div>
        <button type="button" class="e-btn primary" data-again>New round · 10 new questions</button>
      </div></div>`;
      return;
    }
    const item = set[i];
    root.innerHTML = `<div class="sa sa-quiz">
      <div class="sa-progress"><i style="width:${i * 10}%"></i></div>
      <div class="e-card sa-q"><span class="e-label">${esc(item.topic)} · question ${i + 1} of 10</span><h2>${esc(item.q)}</h2>
        <div class="sa-opts">${item.options.map((o, j) => `<button type="button" data-opt="${j}" class="${picked == null ? '' : j === item.answer ? 'right' : j === picked ? 'wrong' : 'dim'}" ${picked == null ? '' : 'disabled'}>${esc(o)}</button>`).join('')}</div>
        ${picked == null ? '' : `<div class="sa-why ${picked === item.answer ? 'right' : 'wrong'}"><b>${picked === item.answer ? 'Correct' : 'Not quite'}</b><span>${esc(item.why)}</span></div>
        <button type="button" class="e-btn primary" data-next>${i === 9 ? 'See my score' : 'Next question'}</button>`}
      </div>
      <p class="sa-note">Score ${score} · streak ${stats.streak} day${stats.streak === 1 ? '' : 's'} · best ${stats.best}/10</p>
    </div>`;
  }
  root.addEventListener('click', event => {
    const o = event.target.closest('[data-opt]');
    if (o && picked == null) { picked = Number(o.dataset.opt); if (picked === set[i].answer) score++; render(); return; }
    if (event.target.closest('[data-next]')) { i++; picked = null; if (i >= set.length) finish(); render(); return; }
    if (event.target.closest('[data-again]')) { set = nextSet(seen()); i = 0; score = 0; picked = null; render(); }
  });
  render();
}
