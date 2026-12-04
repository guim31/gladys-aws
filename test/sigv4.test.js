// -----------------------------------------------------------------------------
// Signature Version 4 against the worked examples of the AWS documentation:
// the IAM ListUsers request of "Create a signed AWS API request" and the
// "get-vanilla" case of the SigV4 test suite. The Docker test checks it again
// against moto, which verifies every signature with botocore.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { amzDate, sign, uriEncode } from '../src/aws/sigv4.js';

const EXAMPLE = { keyId: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };
const date = new Date('2015-08-30T12:36:00Z');

test('the IAM example of the AWS documentation', () => {
  const headers = sign(
    {
      method: 'GET',
      url: new URL('https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08'),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    },
    EXAMPLE,
    { region: 'us-east-1', service: 'iam', date },
  );
  assert.equal(
    headers.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, ' +
      'SignedHeaders=content-type;host;x-amz-date, ' +
      'Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
  );
  assert.equal(headers['x-amz-date'], '20150830T123600Z');
  assert.equal(headers.host, undefined, 'fetch sends Host from the URL');
});

test('get-vanilla of the SigV4 test suite', () => {
  const headers = sign({ method: 'GET', url: new URL('https://example.amazonaws.com/') }, EXAMPLE, {
    region: 'us-east-1',
    service: 'service',
    date,
  });
  assert.match(
    headers.authorization,
    /Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31$/,
  );
});

test('the path is encoded twice, the body hashed, the key never in the headers', () => {
  const url = new URL(
    `https://lambda.eu-west-3.amazonaws.com/2015-03-31/functions/${uriEncode('arn:aws:lambda:eu-west-3:123456789012:function:a')}/invocations`,
  );
  assert.match(url.pathname, /arn%3Aaws%3Alambda/);
  const a = sign({ method: 'POST', url, body: '{}' }, EXAMPLE, {
    region: 'eu-west-3',
    service: 'lambda',
    date,
  });
  const b = sign({ method: 'POST', url, body: '{"a":1}' }, EXAMPLE, {
    region: 'eu-west-3',
    service: 'lambda',
    date,
  });
  assert.notEqual(a.authorization, b.authorization);
  assert.ok(!JSON.stringify(a).includes(EXAMPLE.secretKey));
});

test('uriEncode and amzDate', () => {
  assert.equal(uriEncode("a b!'()*~._-é"), 'a%20b%21%27%28%29%2A~._-%C3%A9');
  assert.equal(amzDate(new Date('2026-12-04T09:05:03.123Z')), '20261204T090503Z');
});
