// Stratos API: one published chart document.
// Query: /api/chart?cycle=2610&file=00375AD.PDF                    (FAA d-TPP)
//        /api/chart?source=austrocontrol&icao=LOWW&cycle=261030&pdf=LO_AD_2_LOWW_1-1_en.pdf
//        /api/chart?source=sia-france&icao=LFPG&edition=eAIP_29_OCT_2026&pdf=AD_2_LFPG_SID_...pdf
//        /api/chart?source=sia-france&icao=LFPG&edition=eAIP_29_OCT_2026   (aerodrome sheet)
//        /api/chart?source=gcaa&icao=OMDB&pkg=2026-P12&pdf=OMDB-AD-2-21_2026-08.pdf
//
// A deliberately narrow pass-through. The only hosts, path shapes and document
// names that can be requested are those the publishing authority actually
// serves, and only where its terms allow Stratos to display the document:
//   - FAA d-TPP: U.S. Government work, public domain.
//   - AIP Austria: CC BY 4.0, attribution shown beside the chart.
//   - AIP France: Licence Ouverte, attribution shown beside the chart.
//   - AIP UAE: CC BY 4.0 under the GCAA open data policy, attribution shown.
//   - ChartFox (/api/chart?source=chartfox&id=<uuid>): the document ChartFox
//     itself names for that chart, read with the user's own ChartFox token.
// No other URL, header or credential is forwarded.

import { EAIP_SOURCES, franceChartUrl, francePdfUrl, isEaipPdfName, uaeChartUrl } from '../app/js/lib/eaip.js';
import { airmateDocument } from './airmate.js';

// FAA names continuation sheets with an underscore (00582HAROB_C.PDF); still no dots or slashes.
const ALLOWED_FILE = /^[A-Z0-9][A-Z0-9_]{0,23}\.PDF$/;
const ALLOWED_CYCLE = /^\d{4}$/;
const ALLOWED_EAIP_CYCLE = /^\d{6}$/;
const ALLOWED_ICAO = /^[A-Z]{4}$/;
const MAX_BYTES = 24 * 1024 * 1024;

// ChartFox also lists charts published as pictures (Canada's are PNG); the app puts those on a page itself.
const DOCUMENT_TYPES = [['%PDF', 'application/pdf'], ['\x89PNG', 'image/png'], ['\xff\xd8\xff', 'image/jpeg'], ['GIF8', 'image/gif']];

/** The type a document's own first bytes say it is, or '' when it is not a chart. Exported for tests. */
export function documentType(body) {
  const known = DOCUMENT_TYPES.find(([magic]) => body.subarray(0, magic.length).toString('latin1') === magic);
  return known ? known[1] : '';
}

// HTTP header values are latin-1, but a credit line is written for people and
// may carry a typographic dash or a copyright sign. Fold those to their plain
// ASCII equivalents so a credit can never break the document response.
export function headerText(value) {
  return String(value == null ? '' : value)
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00a9/g, '(c)')
    .replace(/\u00ae/g, '(r)')
    .replace(/\u2122/g, '(tm)')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E]/g, '');
}

function fail(res, status, error, message) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({ error, message });
}

/** Resolve the request to one allowlisted URL, or null. Exported for tests. */
export function documentUrl(query) {
  const source = String((query && query.source) || '').trim().toLowerCase();
  if (source === 'austrocontrol' || source === 'austrocontrol-eaip') {
    const cycle = String(query.cycle || '').trim();
    const icao = String(query.icao || '').trim().toUpperCase();
    // The published file name is matched case-insensitively but forwarded in
    // the case the authority uses: the AIP serves "_en.pdf" and 404s on "_EN.PDF".
    const pdf = String(query.pdf || '').trim();
    const provider = EAIP_SOURCES['austrocontrol-eaip'];
    if (!ALLOWED_EAIP_CYCLE.test(cycle) || !ALLOWED_ICAO.test(icao) || !isEaipPdfName(pdf)) return null;
    // The document belongs to the airport it names: LOWW charts cannot be
    // requested through another aerodrome's path.
    if (!new RegExp(`_${icao}_`, 'i').test(pdf)) return null;
    return {
      url: `${provider.base}/${cycle}/Charts/${icao}/${pdf}`,
      credit: provider.attribution,
    };
  }
  if (source === 'sia-france') {
    const edition = String(query.edition || '').trim();
    const icao = String(query.icao || '').trim().toUpperCase();
    const pdf = String(query.pdf || '').trim();
    if (!ALLOWED_ICAO.test(icao)) return null;
    const provider = EAIP_SOURCES['sia-france'];
    // Without a name the aerodrome sheet is served from its stable direct path.
    // With one, it must be a chart the SIA publishes for this very airport in
    // this edition's Cartes folder: the URL is built here, never taken from the
    // caller, so a chart cannot be fetched from another aerodrome's folder.
    const url = pdf ? franceChartUrl(provider, edition, icao, pdf) : francePdfUrl(provider, edition, icao);
    return url ? { url, credit: provider.attribution } : null;
  }
  if (source === 'gcaa') {
    // Rebuilt from a package folder, the ICAO and a file name the GCAA uses for
    // that very airport; nothing else from the query reaches the upstream URL.
    const icao = String(query.icao || '').trim().toUpperCase();
    if (!ALLOWED_ICAO.test(icao)) return null;
    const provider = EAIP_SOURCES['gcaa-uae'];
    const url = uaeChartUrl(provider, String(query.pkg || '').trim(), icao, String(query.pdf || '').trim());
    return url ? { url, credit: provider.attribution } : null;
  }
  if (source === 'airmate') {
    // The caller names an airport and a document; the address comes from the
    // catalogue Airmate returned, never from the query string.
    const icao = String(query.icao || '').trim().toUpperCase();
    const doc = String(query.doc || '').trim().toUpperCase();
    if (!ALLOWED_ICAO.test(icao) || !/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(doc)) return null;
    return airmateDocument(icao, doc);
  }
  const cycle = String((query && query.cycle) || '').trim();
  const file = String((query && query.file) || '').trim().toUpperCase();
  if (!ALLOWED_CYCLE.test(cycle) || !ALLOWED_FILE.test(file)) return null;
  return {
    url: `https://aeronav.faa.gov/d-tpp/${cycle}/${file}`,
    credit: 'U.S. Government work — public domain (FAA)',
  };
}

const CHARTFOX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A ChartFox chart's own document, read with the user's own ChartFox token.
 *  The token is forwarded to api.chartfox.org only and never stored; the
 *  document address is the one ChartFox returns for that chart, so this can
 *  never fetch a URL the caller chose. Null when ChartFox gives no usable file. */
export async function chartfoxDocument(id, authorization, fetchImpl = fetch) {
  if (!CHARTFOX_ID.test(String(id || '')) || !/^Bearer [\w.~+/=-]+$/.test(String(authorization || ''))) return null;
  const response = await fetchImpl(`https://api.chartfox.org/v2/charts/${id}`, {
    headers: { Accept: 'application/json', Authorization: authorization },
  });
  if (!response.ok) return null;
  const chart = await response.json().catch(() => null);
  if (!chart || chart.requires_preauth) return null;
  // ChartFox's own file first, then the publisher's original address: a
  // publisher's server may refuse a request from a cloud host.
  const urls = [...new Set([chart.url, chart.source_url].filter(u => typeof u === 'string' && /^https:\/\//.test(u)))];
  if (!urls.length) return null;
  const credit = String((chart.source && (chart.source.copyright_statement_short || chart.source.display_name)) || 'ChartFox')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  // A file on ChartFox's own hosts is read with the same sign-in; nobody else gets the token.
  const headers = url => (isChartfoxHost(url) ? { Authorization: authorization } : {});
  return { url: urls[0], urls, headers, credit: `${credit} via ChartFox`, private: true };
}

function isChartfoxHost(url) {
  try { return /(^|\.)chartfox\.org$/i.test(new URL(url).hostname); } catch (_) { return false; }
}

export default async function handler(req, res) {
  const query = req.query || {};
  const target = String(query.source || '').toLowerCase() === 'chartfox'
    ? await chartfoxDocument(query.id, req.headers && req.headers.authorization).catch(() => null)
    : documentUrl(query);
  if (!target) {
    fail(res, 400, 'bad-request', 'Invalid chart request.');
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    let buffer = null;
    const reasons = [];
    // An address can answer with a web page instead of the document, so each is read before it counts.
    for (const url of target.urls || [target.url]) {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Stratos/2 (flight simulation companion; published aeronautical charts)',
          Accept: 'application/pdf, */*;q=0.5',
          ...(target.headers ? target.headers(url) : {}),
        },
      });
      const host = new URL(url).hostname;
      if (!response.ok) { reasons.push(`${host} answered ${response.status}`); continue; }
      if (Number(response.headers.get('content-length') || 0) > MAX_BYTES) { reasons.push(`${host} sent a document larger than Stratos will serve`); continue; }
      const body = Buffer.from(await response.arrayBuffer());
      if (body.byteLength <= MAX_BYTES && documentType(body)) { buffer = body; break; }
      reasons.push(`${host} did not return a chart (it sent ${String(response.headers.get('content-type') || 'unknown').split(';')[0]})`);
    }
    if (!buffer) {
      fail(res, 502, 'upstream', `The document source could not be read (${reasons.join('; ')}).`);
      return;
    }
    res.setHeader('Content-Type', documentType(buffer));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Attribution travels with the document so it is credited wherever it is
    // rendered, not only in the page that requested it.
    res.setHeader('X-Chart-Attribution', headerText(target.credit));
    // The cycle is part of the URL, so a document never changes in place.
    // A ChartFox document was read with one user's sign-in: no shared cache.
    res.setHeader('Cache-Control', target.private ? 'private, no-store' : 'public, max-age=31536000, s-maxage=31536000, immutable');
    res.status(200).send(buffer);
  } catch (error) {
    fail(res, 502, 'upstream',
      error && error.name === 'AbortError' ? 'The document request timed out.' : (error.message || String(error)));
  } finally {
    clearTimeout(timer);
  }
}
