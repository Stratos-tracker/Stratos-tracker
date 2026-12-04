#!/usr/bin/env node
/* The STRATOS category: a read-only showcase of the app.
     ✨┃features   one post per feature, each with a screenshot
     📖┃tutorials  step-by-step guides, with screenshots
   $env:DISCORD_TOKEN = '<bot token>'; node community/discord/stratos.mjs <server id>
   Safe to re-run: it reuses the category and channels, and only posts into an empty channel.
   Screenshots come from community/discord/images (taken from the app with a sample plan). */
import fs from 'node:fs';
import path from 'node:path';

const guild = process.argv.slice(2).find(arg => /^\d{15,22}$/.test(arg));
const token = process.env.DISCORD_TOKEN;
if (!guild || !token) throw new Error('Usage: set DISCORD_TOKEN, then: node community/discord/stratos.mjs <server id>');
const IMAGES = path.join(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1'), 'images');
const ACCENT = 0x38bdf8;
const SITE = 'https://www.stratos-tracker.com';

async function api(method, route, body, files) {
  for (;;) {
    let init;
    if (files) {
      const form = new FormData();
      form.append('payload_json', JSON.stringify(body));
      files.forEach((name, i) => form.append(`files[${i}]`, new Blob([fs.readFileSync(path.join(IMAGES, name))], { type: 'image/png' }), name));
      init = { method, headers: { Authorization: `Bot ${token}` }, body: form };
    } else {
      init = { method, headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined };
    }
    const res = await fetch(`https://discord.com/api/v10${route}`, init);
    if (res.status === 429) { const wait = ((await res.json()).retry_after || 1) * 1000; await new Promise(r => setTimeout(r, wait)); continue; }
    const data = res.status === 204 ? null : await res.json();
    if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  }
}

const FEATURES = [
  { title: '🗺️ Worldwide charts', image: 'charts.png', text: 'Airport diagrams, SIDs, STARs and approaches for airports around the world, right inside the EFB. Pick your departure or arrival from the plan and the charts load on their own. Pin a chart to the map and it sits under your aircraft.' },
  { title: '📄 Flight plan & OFP', image: 'ofp.png', text: 'Import your SimBrief plan in one tap with **IMPORT F-PLN** (top right of the EFB). You get a clean flight card: departure and arrival, runways, SID and STAR, the route, cruise level, fuel and weights.' },
  { title: '📡 Live Flight Deck map', image: 'flight-deck.png', text: 'Follow your flight live on a satellite or chart map, with your route, the active leg, airports and VATSIM traffic. The telemetry bar shows speed, altitude, the next waypoint and your ETA while you fly.' },
  { title: '🛫 Takeoff performance', image: 'performance.png', text: 'V1, VR, V2 and FLEX/assumed temperature from data for each aircraft type (A320 family, 737, 777, A330, A340 and more). Also takeoff distance, accelerate-stop, accelerate-go, engine-out climb gradient and your max takeoff weight. Simulator use only.' },
  { title: '🌦️ Weather', image: 'weather.png', text: 'METARs and TAFs for your departure, arrival and alternate, decoded so they are easy to read before you go.' },
  { title: '✅ Checklists', image: 'checklists.png', text: 'Normal checklists for each phase of flight, matched to your aircraft. Tick items as you go.' },
];

const TUTORIALS = [
  { title: '1️⃣ Install Stratos and connect your sim', text: [
    `**1.** Download Stratos for free from ${SITE}.`,
    '**2.** Windows: run `Stratos-Setup.exe`. The desktop app starts the simulator bridge for you.',
    '**3.** Start X-Plane 12 or MSFS 2020/2024 and load a flight.',
    '**4.** The EFB shows **LIVE** at the top once it sees your aircraft.',
    'Stuck? Ask in 🔌┃bridge-setup.',
  ].join('\n') },
  { title: '2️⃣ Import your SimBrief flight plan', image: 'settings-simbrief.png', text: [
    '**1.** Open the EFB and go to **Settings**.',
    '**2.** Under **SimBrief**, enter your Pilot ID or username and press **Save and fetch**.',
    '**3.** Next time, just press **IMPORT F-PLN** at the top right. Stratos also fetches your latest plan by itself when you open the EFB, and every 5 minutes.',
    '**4.** Open **OFP** to see the whole plan.',
  ].join('\n') },
  { title: '3️⃣ Find the charts for your flight', image: 'charts.png', text: [
    '**1.** Open **Charts** in the EFB.',
    '**2.** Tap **DEP** or **ARR** to load the airports from your plan, or type any ICAO code.',
    '**3.** Filter by Diagram, SID, STAR or Approach, then pick a chart.',
    '**4.** Use **Map** to place the chart on the Flight Deck map under your aircraft.',
  ].join('\n') },
  { title: '4️⃣ Calculate your takeoff speeds', image: 'performance.png', text: [
    '**1.** Open **Performance**. With the sim connected your aircraft is detected; otherwise choose it.',
    '**2.** Check the airport and runway, then enter the runway length and your takeoff weight.',
    '**3.** OAT, QNH and wind fill in from the latest METAR.',
    '**4.** Read V1, VR, V2, flaps and FLEX/assumed temperature. The card turns red if the runway or climb limits your weight.',
  ].join('\n') },
];

const everyone = guild; // the @everyone role has the server's id
const READONLY = [{ id: everyone, type: 0, allow: String(1024 | 65536), deny: String(2048 | 274877906944 | 34359738368 | 64) }];

const channels = await api('GET', `/guilds/${guild}/channels`);
let category = channels.find(c => c.type === 4 && /stratos/i.test(c.name));
if (!category) category = await api('POST', `/guilds/${guild}/channels`, { name: '🛩️ STRATOS', type: 4, position: 1, permission_overwrites: READONLY });
console.log(`category  ${category.name}`);

async function channel(name, topic) {
  const found = channels.find(c => c.parent_id === category.id && c.name === name);
  if (found) return found;
  return api('POST', `/guilds/${guild}/channels`, { name, type: 0, topic, parent_id: category.id, permission_overwrites: READONLY });
}

async function fill(ch, intro, posts) {
  const existing = await api('GET', `/channels/${ch.id}/messages?limit=1`);
  if (existing.length) { console.log(`#${ch.name}  already has posts, left as is`); return; }
  await api('POST', `/channels/${ch.id}/messages`, { content: intro });
  for (const post of posts) {
    const embed = { title: post.title, description: post.text, color: ACCENT };
    if (post.image) embed.image = { url: `attachment://${post.image}` };
    await api('POST', `/channels/${ch.id}/messages`, { embeds: [embed] }, post.image ? [post.image] : null);
  }
  console.log(`#${ch.name}  ${posts.length} posts`);
}

const features = await channel('✨┃features', 'Everything Stratos can do, with screenshots ✈️');
const tutorials = await channel('📖┃tutorials', 'Step-by-step guides to get the most out of Stratos 📖');
await fill(features, `# ✨ Stratos features\nA quick tour of the app. Download it free at ${SITE}`, FEATURES);
await fill(tutorials, '# 📖 Tutorials\nNew to Stratos? Start with 1️⃣ and work down.', TUTORIALS);
