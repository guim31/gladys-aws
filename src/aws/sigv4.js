// -----------------------------------------------------------------------------
// AWS Signature Version 4, written from the AWS documentation
// (https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html).
// Three small JSON or form APIs do not justify the 20 MB of the official
// clients: this file signs a request, nothing else. The secret key only
// enters the HMAC; it is never returned, logged nor kept.
//
// test/sigv4.test.js checks it against the examples of the AWS documentation,
// and the Docker test against moto with signature checking turned on.
// -----------------------------------------------------------------------------

import { createHash, createHmac } from 'node:crypto';

const ALGORITHM = 'AWS4-HMAC-SHA256';

export const sha256Hex = (data) => createHash('sha256').update(data, 'utf8').digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 encoding, as SigV4 wants it: only A-Z a-z 0-9 - _ . ~ stay. */
export const uriEncode = (value) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** `20261203T101500Z` from a date. */
export const amzDate = (date) =>
  date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** One header value as SigV4 wants it: trimmed, inner runs of spaces collapsed. */
const canonicalValue = (value) => String(value).trim().replace(/\s+/g, ' ');

/**
 * The canonical path: every segment of the path sent on the wire encoded once
 * more (all services but S3 want the path encoded twice).
 */
const canonicalPath = (pathname) =>
  pathname
    .split('/')
    .map((segment) => uriEncode(segment))
    .join('/') || '/';

const canonicalQuery = (searchParams) =>
  [...searchParams.entries()]
    .map(([key, value]) => [uriEncode(key), uriEncode(value)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

/**
 * The headers to send with a request: the given ones, `X-Amz-Date` and
 * `Authorization`. `Host` is signed from the URL, which fetch sends as is.
 * @param {object} request
 * @param {string} request.method
 * @param {URL} request.url its pathname already encoded for the wire
 * @param {Record<string, string>} [request.headers] the other headers to sign
 * @param {string} [request.body]
 * @param {{ keyId: string, secretKey: string }} credentials
 * @param {{ region: string, service: string, date: Date }} scope
 */
export function sign(
  { method, url, headers = {}, body = '' },
  { keyId, secretKey },
  { region, service, date },
) {
  const stamp = amzDate(date);
  const day = stamp.slice(0, 8);
  const all = { ...headers, host: url.host, 'x-amz-date': stamp };
  const byName = Object.fromEntries(
    Object.entries(all).map(([name, value]) => [name.toLowerCase(), canonicalValue(value)]),
  );
  const names = Object.keys(byName).sort();
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    method,
    canonicalPath(url.pathname),
    canonicalQuery(url.searchParams),
    names.map((name) => `${name}:${byName[name]}\n`).join(''),
    signedHeaders,
    sha256Hex(body),
  ].join('\n');
  const credentialScope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = [ALGORITHM, stamp, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${secretKey}`, day);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  const { host: _host, ...sent } = all;
  return {
    ...sent,
    authorization: `${ALGORITHM} Credential=${keyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}
