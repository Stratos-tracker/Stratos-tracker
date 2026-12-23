// Makes the small lists the site's services read instead of the publishers' big files (see api/_lists.js):
//   lists/faa/<cycle>/<n>.json   US charts, for the edition in force and the next one once it is out
//   lists/runways/<n>.json       runway ends
//   lists/airports.txt           airport search
// Run after build.mjs, which empties the folder. A publisher that can't be reached is skipped with a
// warning: that service then reads the big file itself.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { faaCycle } from '../app/js/lib/charts.js';
import { SHARDS, shardOf } from '../api/_lists.js';
import { faaAirports, faaPublication } from '../api/charts.js';
import { airportLines, downloadCsv } from '../api/ourairports.js';
import { loadRunways } from '../api/runways.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public', 'lists');

const write = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(OUT, name)), { recursive: true });
  fs.writeFileSync(path.join(OUT, name), text);
};
const writeShards = (folder, entries, wrap = list => list) => {
  const shards = Array.from({ length: SHARDS }, () => ({}));
  for (const [code, value] of entries) shards[shardOf(code)][code] = value;
  shards.forEach((list, n) => write(`${folder}/${n}.json`, JSON.stringify(wrap(list))));
};

async function charts(cycle, optional) {
  const found = await faaPublication(cycle);
  if (!found) { if (optional) return 'not published yet'; throw new Error('not reachable'); }
  const { header, text } = found;
  const airports = Object.entries(faaAirports(text));
  if (airports.length < 3000 || !(header.from < header.to)) throw new Error(`only ${airports.length} airports`);
  writeShards(`faa/${cycle}`, airports, list => ({ header, cycle: header.cycle || cycle, at: Date.now(), airports: list }));
  return `${airports.length} codes`;
}

const jobs = {
  [`US charts ${faaCycle()}`]: () => charts(faaCycle()),
  [`US charts ${faaCycle(Date.now() + 28 * 86400000)}`]: () => charts(faaCycle(Date.now() + 28 * 86400000), true),
  runways: async () => { const rows = await loadRunways(); writeShards('runways', rows); return `${rows.size} airports`; },
  airports: async () => { const text = airportLines(await downloadCsv()); write('airports.txt', text); return `${(text.length / 1e6).toFixed(1)} MB`; },
};
await Promise.all(Object.entries(jobs).map(async ([name, job]) => {
  try { console.log(`${name}: ${await job()}`); } catch (error) { console.log(`::warning::${name} list not made: ${error.message}`); }
}));
