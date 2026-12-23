// Stratos API: the terminal chart catalogue for one airport.
// Query: /api/charts?icao=KJFK
//
// Four publishers are integrated, each because its own terms allow it:
//   - FAA d-TPP (U.S. Government work, public domain): one metafile per cycle.
//   - AIP Austria (CC BY 4.0): the authority's chart index per aerodrome.
//   - AIP France (Licence Ouverte): every chart the SIA lists in the airport's
//     Cartes folder — aerodrome, SID, STAR and instrument approach.
//   - AIP UAE (GCAA open data policy, CC BY 4.0): every chart figure on the
//     airport's AD 2 page, in the copy in force today.
// Every other authority is a link in data/chart-sources.js, not a catalogue:
// a publicly readable AIP is not a redistribution licence.
//
// Each source is cached only for its own publication cycle window. The FAA list
// prepared with the site is used only inside the dates the FAA printed on it, so
// an expired procedure is never shown as current.

import { FAA_BASE, faaCycle, parseFaaAirport, parseMetafileHeader } from '../app/js/lib/charts.js';
import { chartGeoref } from '../data/chart-georef.js';
import { airmateDocuments } from './airmate.js';
import { readList, shardOf } from './_lists.js';
import {
  eaipAirportPage, eaipForIcao, eaipPdfUrl, franceAirportPageUrl, franceChartUrl, francePdfUrl,
  parseEaipCharts, parseEaipCycleIndex, parseEaipValidity, parseFranceCharts, parseFranceEdition,
  parseUaeCharts, parseUaeEdition, uaeAirportPage, uaeChartUrl, uaeMenuUrl,
} from '../app/js/lib/eaip.js';

const CACHE_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT = 25000;

let faaCache = null; // { text, header, at, cycle }
let faaPending = null;

async function download(url, accept = 'text/xml,application/xml,text/html') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: accept,
        'User-Agent': 'Stratos/2 (flight simulation companion; charts from the publishing authority)',
      },
    });
    if (!response.ok) return null;
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

/** One FAA publication, or null when the FAA doesn't serve it. */
export async function faaPublication(cycle) {
  const text = await download(`${FAA_BASE}/${cycle}/xml_data/d-TPP_Metafile.xml`);
  return text && text.includes('<digital_tpp') ? { text, header: parseMetafileHeader(text) } : null;
}

/** Every airport of a publication as { code: { name, records } }, under each code parseFaaAirport answers to. */
export function faaAirports(xml) {
  const airports = {};
  for (const [block, tag] of xml.matchAll(/<airport_name\b([^>]*)>[\s\S]*?<\/airport_name>/g)) {
    const [local, international] = ['apt_ident', 'icao_ident'].map(key => (tag.match(new RegExp(`${key}="([^"]*)"`)) || [])[1] || '');
    for (const code of [international, local, `K${local}`, `P${local}`]) {
      const wanted = code.toUpperCase();
      const found = airports[wanted] ? null : parseFaaAirport(block, wanted);
      if (found) airports[wanted] = { name: found.name, records: found.records };
    }
  }
  return airports;
}

/** The prepared answer for one airport: { header, cycle, at, block }, or null when the big file must be read. */
async function preparedFaa(icao) {
  const list = JSON.parse(await readList(`faa/${faaCycle()}/${shardOf(icao)}.json`) || 'null');
  if (!list || !(list.header.from <= Date.now() && Date.now() < list.header.to)) return null;
  return { ...list, block: list.airports[icao] || null };
}

async function faaCatalogue() {
  if (faaCache && Date.now() - faaCache.at < CACHE_MS) return faaCache;
  if (faaPending) return faaPending;
  faaPending = (async () => {
    // The 28-day guess can land in the gap around a cycle change, so try the
    // neighbouring cycles too and keep whichever publication the FAA serves.
    for (const step of [0, 1, -1, 2]) {
      const guess = faaCycle(Date.now() + step * 28 * 86400000);
      const found = await faaPublication(guess);
      if (!found) continue;
      faaCache = { ...found, at: Date.now(), cycle: found.header.cycle || guess };
      return faaCache;
    }
    throw new Error('The FAA d-TPP publication could not be reached.');
  })().finally(() => { faaPending = null; });
  return faaPending;
}

/* ── eAIP publishers ──────────────────────────────────────────────────── */

const eaipCache = new Map(); // key: `${source.id}:${icao}:${edition}`
const editionCache = new Map(); // key: source.id → { edition, at }

/**
 * Current publication of one eAIP, read from the publisher's own index. The
 * edition is never computed here: a guessed folder would either 404 or, worse,
 * serve the previous cycle's charts as if they were current.
 */
async function eaipEdition(source) {
  const hit = editionCache.get(source.id);
  if (hit && Date.now() - hit.at < 60 * 60 * 1000) return hit.edition;
  const html = await download(source.cycleIndexUrl, 'text/html');
  if (source.kind === 'uae-eaip') {
    const edition = parseUaeEdition(html);
    if (!edition) throw new Error(`${source.name}: the publication package could not be read.`);
    editionCache.set(source.id, { edition, at: Date.now() });
    return edition;
  }
  if (source.kind === 'france-atlas') {
    const edition = parseFranceEdition(html);
    if (!edition) throw new Error(`${source.name}: the publication edition could not be read.`);
    editionCache.set(source.id, { edition, at: Date.now() });
    return edition;
  }
  const cycle = parseEaipCycleIndex(html);
  if (!cycle) throw new Error(`${source.name}: the publication cycle could not be read.`);
  const edition = { folder: cycle, cycle, effective: null, expires: null };
  editionCache.set(source.id, { edition, at: Date.now() });
  return edition;
}

/** True when the publisher actually serves this document, without pulling it all. */
async function documentExists(url) {
  const headers = {
    Accept: 'application/pdf',
    'User-Agent': 'Stratos/2 (flight simulation companion; charts from the publishing authority)',
  };
  const attempt = async (method, extra) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
    try {
      return await fetch(url, { method, headers: { ...headers, ...extra }, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    let response = await attempt('HEAD');
    // Some publishers answer HEAD with 405; a one-byte range proves it instead.
    if (response.status === 405 || response.status === 501) {
      response = await attempt('GET', { Range: 'bytes=0-4' });
    }
    return response.ok && String(response.headers.get('content-type') || '').includes('pdf');
  } catch (_) {
    return false;
  }
}

async function eaipCatalogue(source, icao) {
  const edition = await eaipEdition(source);
  const key = `${source.id}:${icao}:${edition.folder}`;
  const hit = eaipCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;

  let charts;
  let effective = edition.effective;
  let expires = edition.expires;
  if (source.kind === 'uae-eaip') {
    // The package menu points each airport at the AD 2 page in force, which may
    // sit in an older package; that page's figures carry the charts.
    const menu = await download(uaeMenuUrl(source, edition.folder), 'text/html');
    const page = uaeAirportPage(source, edition.folder, menu, icao);
    const html = page ? await download(page.url, 'text/html') : null;
    charts = (html ? parseUaeCharts(html, { icao, amdtEffective: edition.amdtEffective[page.pkg] }) : []).map(chart => ({
      ...chart,
      cycle: edition.cycle,
      edition: page.pkg,
      url: uaeChartUrl(source, page.pkg, icao, chart.pdf),
    })).filter(chart => chart.url);
    if (!charts.length) return null;
  } else if (source.kind === 'france-atlas') {
    // The SIA's eAIP page for the airport lists every chart in its Cartes
    // folder — aerodrome, SID, STAR and approach — as per-chart PDFs, so the
    // catalogue is read from the publisher's own page rather than assumed.
    const page = franceAirportPageUrl(source, edition.folder, icao);
    const html = page ? await download(page, 'text/html') : null;
    charts = (html ? parseFranceCharts(html, { icao }) : []).map(chart => ({
      ...chart,
      cycle: edition.cycle,
      edition: edition.folder,
      icao: String(icao).toUpperCase(),
      url: franceChartUrl(source, edition.folder, icao, chart.pdf),
    })).filter(chart => chart.url);
    if (!charts.length) {
      // The page can be unavailable; the aerodrome sheet is still published on a
      // stable direct path, so it is the honest fallback rather than an empty list.
      const url = francePdfUrl(source, edition.folder, icao);
      if (!url || !(await documentExists(url))) return null;
      charts = [{
        code: 'VAC',
        title: 'Aerodrome chart — VAC',
        caption: 'Visual approach chart',
        pdf: `AD-2.${String(icao).toUpperCase()}.pdf`,
        category: 'diagram',
        cycle: edition.cycle,
        edition: edition.folder,
        icao: String(icao).toUpperCase(),
        url,
      }];
    }
  } else {
    const html = await download(eaipAirportPage(source, edition.folder, icao), 'text/html');
    if (!html) return null;
    charts = parseEaipCharts(html, { icao, cycle: edition.folder }).map(chart => ({
      ...chart,
      url: eaipPdfUrl(source, edition.folder, icao, chart.pdf),
    }));
    if (!charts.length) return null;
    const validity = parseEaipValidity(html);
    effective = validity.effective;
    expires = validity.expires;
  }

  const entry = {
    source: source.id,
    sourceName: `${source.name} (${source.licenceLabel})`,
    license: source.attribution,
    attribution: source.attribution,
    cycle: edition.cycle,
    effective,
    expires,
    checkedAt: Date.now(),
    at: Date.now(),
    icao,
    charts,
  };
  eaipCache.set(key, entry);
  return entry;
}

export default async function handler(req, res) {
  const icao = String((req.query && req.query.icao) || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{3,5}$/.test(icao)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ error: 'A 3-5 character airport identifier is required.' });
    return;
  }

  /* Airmate first when it is licensed: it is the only source that also
     publishes the calibration, so its charts can be placed on the map without
     the pilot having to line them up. Unlicensed, it answers null and the free
     authorities below carry on exactly as before. */
  const airmate = await airmateDocuments(icao);
  if (airmate) {
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=3600');
    res.status(200).json({
      source: 'airmate',
      sourceName: 'Airmate AIP',
      license: airmate.licensed,
      attribution: airmate.licensed,
      cycle: airmate.cycle,
      effective: airmate.effective,
      expires: airmate.expires,
      checkedAt: Date.now(),
      icao,
      charts: airmate.charts.map(chart => ({
        code: chart.code,
        title: chart.title,
        category: chart.category,
        icao,
        // The proxy address, not Airmate's: the document is resolved server-side.
        url: `/api/chart?source=airmate&icao=${encodeURIComponent(icao)}&doc=${encodeURIComponent(chart.code)}`,
        georef: chart.georef || chartGeoref({ source: 'airmate', icao, pdf: chart.code, code: chart.code }),
      })),
    });
    return;
  }

  const eaip = eaipForIcao(icao);
  if (eaip) {
    let data;
    try {
      data = await eaipCatalogue(eaip, icao);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({ error: 'source-unavailable', message: error.message || String(error), retry: true });
      return;
    }
    if (!data) {
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=600');
      res.status(404).json({
        source: eaip.id,
        sourceName: eaip.name,
        license: eaip.attribution,
        icao,
        charts: [],
        unsupported: true,
        message: `${eaip.name} publishes no aerodrome chart index for ${icao}.`,
      });
      return;
    }
    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=3600');
    res.status(200).json({
      source: data.source,
      sourceName: data.sourceName,
      license: data.license,
      attribution: data.attribution,
      cycle: data.cycle,
      effective: data.effective,
      expires: data.expires,
      checkedAt: data.checkedAt,
      icao,
      charts: data.charts.map(chart => ({
        code: chart.code,
        title: chart.title,
        pdf: chart.pdf,
        url: chart.url,
        category: chart.category,
        icao: chart.icao || icao,
        edition: chart.edition || null,
        georef: chartGeoref({ source: data.source, icao, pdf: chart.pdf, code: chart.code }),
      })),
    });
    return;
  }

  /* United States: the FAA d-TPP (public domain). A licensed Airmate source,
     when configured, answered above and takes precedence. */
  let data;
  try {
    data = await preparedFaa(icao) || await faaCatalogue();
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'source-unavailable', message: error.message || String(error), retry: true });
    return;
  }

  const base = {
    source: 'faa-dtpp',
    sourceName: 'FAA Digital Terminal Procedures',
    license: 'U.S. Government work - public domain',
    effective: data.header.from,
    expires: data.header.to,
    checkedAt: data.at,
    icao,
  };

  const block = data.text ? parseFaaAirport(data.text, icao) : data.block;
  if (!block || !block.records.length) {
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=600');
    res.status(404).json({
      ...base,
      cycle: data.cycle,
      unsupported: true,
      charts: [],
      message: `No FAA d-TPP charts are published for ${icao}. Stratos shows a national authority's charts `
        + 'only where its terms allow in-app display; every other publisher is linked from its official site.',
    });
    return;
  }

  res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=3600');
  res.status(200).json({
    ...base,
    cycle: data.cycle,
    airport: block.name,
    charts: block.records.map(record => ({
      code: record.code,
      title: record.title,
      pdf: record.pdf,
      amended: record.amended,
      georef: chartGeoref({ source: 'faa-dtpp', icao, pdf: record.pdf, code: record.code }),
    })),
  });
}
