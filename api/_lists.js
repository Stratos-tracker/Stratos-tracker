// Small lists made when the site is built (cloudflare/build-lists.mjs), so a request never has to read
// the 16 MB FAA index or the 12 MB airport file: Cloudflare's free plan stops a request after about 10 ms of work.
// readList answers null wherever they don't exist (dev server, tests, a failed download at build time),
// and each service then reads the publisher's own file, as before.
export const SHARDS = 256;

export const shardOf = code => [...code].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % SHARDS, 7);

export async function readList(path) {
  try {
    return (await globalThis.STRATOS_READ_LIST?.(path)) || null;
  } catch (_) {
    return null;
  }
}
