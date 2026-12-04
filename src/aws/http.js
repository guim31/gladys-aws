// -----------------------------------------------------------------------------
// The one function that talks to the network, on the fetch of Node. The client
// takes it as a parameter: the tests replace it with an in-memory AWS
// (test/helpers/fakeAws.js). One attempt, never a retry: a message that may
// have left is never sent twice.
// -----------------------------------------------------------------------------

/**
 * @param {string} url absolute URL
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {Record<string, string>} [options.headers]
 * @param {string} [options.body]
 * @param {number} [options.timeoutMs] bounds the whole request, body included
 * @param {number} [options.maxBytes] the body is read up to this size, `tooLarge` beyond
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: string, tooLarge: boolean }>}
 */
export async function httpRequest(
  url,
  { method = 'GET', headers = {}, body, timeoutMs = 10_000, maxBytes = 256 * 1024 } = {},
) {
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, { method, headers, body, redirect: 'error', signal });
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  if (response.body) {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) {
        tooLarge = true;
        break; // leaving the loop cancels the stream
      }
      chunks.push(chunk);
    }
  }
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    body: Buffer.concat(chunks).toString('utf8'),
    tooLarge,
  };
}
