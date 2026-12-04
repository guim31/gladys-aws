// -----------------------------------------------------------------------------
// A small AWS client: the four calls that send something, and the read-only
// calls of the "Check the configuration" action. Each in the protocol of its
// service, signed by src/aws/sigv4.js:
//
//   STS     GetCallerIdentity                 query (form body), XML answer
//   SNS     Publish, GetTopicAttributes       query (form body), XML answer
//   SQS     SendMessage, GetQueueAttributes   AWS JSON 1.0 (X-Amz-Target)
//   Lambda  Invoke (DryRun to check)          REST JSON
//
// One attempt per message, never a retry: the official clients retry up to
// three times, and a message that may have left must not leave twice. The
// secret key never appears in an error, a log line or a state.
// -----------------------------------------------------------------------------

import { sign, uriEncode } from './sigv4.js';
import { TARGET_KINDS, domainOf } from './targets.js';

export const SEND_TIMEOUT_MS = 10_000;
// A synchronous Lambda answers when the function returns: the scene action
// has 30 s, the call 25.
export const SYNC_TIMEOUT_MS = 25_000;
export const CHECK_TIMEOUT_MS = 10_000;

export const ERROR_KINDS = {
  CREDENTIALS: 'credentials', // key unknown, secret wrong
  CLOCK: 'clock', // the clock of Gladys is too far from AWS's
  DENIED: 'denied', // the IAM policy does not allow it
  NOT_FOUND: 'not_found', // topic, queue or function unknown
  THROTTLED: 'throttled', // AWS asks to slow down
  LIMIT: 'limit', // the daily limit of the integration is reached
  REJECTED: 'rejected', // another refusal of the message itself
  FUNCTION: 'function', // the Lambda function ran and failed
  SERVICE: 'service', // 5xx
  UNREACHABLE: 'unreachable', // network, DNS, timeout
  FIELD: 'field', // a field of the action is invalid
  TARGET: 'target', // the target is not of the kind the action needs
};

export class AwsError extends Error {
  /**
   * @param {string} kind one of ERROR_KINDS
   * @param {string} message English, without any secret
   * @param {object} [extra]
   * @param {string} [extra.code] the AWS error code
   * @param {string} [extra.detail] the explanation of AWS, cleaned and shortened
   * @param {string} [extra.field] the invalid field (kind FIELD)
   * @param {boolean} [extra.refused] nothing left: AWS refused it (4xx) or no connection
   * @param {boolean} [extra.timeout] no answer in time: the message may have left
   */
  constructor(kind, message, { code, detail, field, refused = false, timeout = false } = {}) {
    super(message);
    this.name = 'AwsError';
    this.kind = kind;
    this.code = code;
    this.detail = detail;
    this.field = field;
    this.refused = refused;
    this.timeout = timeout;
  }
}

const CREDENTIAL_CODES = new Set([
  'InvalidClientTokenId',
  'UnrecognizedClientException',
  'SignatureDoesNotMatch',
  'InvalidSignatureException',
  'IncompleteSignature',
  'IncompleteSignatureException',
  'MissingAuthenticationToken',
  'MissingAuthenticationTokenException',
  'InvalidAccessKeyId',
  'AuthFailure',
]);
const CLOCK_CODES = new Set(['RequestExpired', 'RequestTimeTooSkewed', 'SignatureExpired']);
const NOT_FOUND_CODES = new Set([
  'NotFound',
  'NotFoundException',
  'QueueDoesNotExist',
  'AWS.SimpleQueueService.NonExistentQueue',
  'NonExistentQueue',
  'ResourceNotFoundException',
]);
const THROTTLED_CODES = new Set([
  'Throttling',
  'ThrottlingException',
  'Throttled',
  'ThrottledException',
  'TooManyRequestsException',
  'RequestThrottled',
  'RequestLimitExceeded',
  'KMSThrottling',
  'KMSThrottlingException',
]);

/** The kind of an AWS error answer. */
export function classify(status, code = '', message = '') {
  if (CLOCK_CODES.has(code) || /signature expired/i.test(message)) {
    return ERROR_KINDS.CLOCK;
  }
  if (CREDENTIAL_CODES.has(code)) {
    return ERROR_KINDS.CREDENTIALS;
  }
  if (
    /^(AccessDenied|AuthorizationError)/.test(code) ||
    /AccessDenied/.test(code) ||
    code === 'OptInRequired'
  ) {
    return ERROR_KINDS.DENIED;
  }
  if (THROTTLED_CODES.has(code) || status === 429) {
    return ERROR_KINDS.THROTTLED;
  }
  if (NOT_FOUND_CODES.has(code) || status === 404) {
    return ERROR_KINDS.NOT_FOUND;
  }
  if (status >= 500) {
    return ERROR_KINDS.SERVICE;
  }
  return ERROR_KINDS.REJECTED;
}

const NOT_CONNECTED = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const KEY_ID_PATTERN = /\b(AKIA|ASIA)[A-Z0-9]{12,}\b/g;

/** A short, printable explanation, without anything that looks like a key. */
export function cleanDetail(text) {
  const clean = String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(KEY_ID_PATTERN, '[key]')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 120 ? `${clean.slice(0, 119)}…` : clean;
}

const decodeXml = (text) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** The text of the first `<tag>` of an XML answer. */
export const xmlValue = (xml, tag) => {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml ?? '');
  return match ? decodeXml(match[1]) : undefined;
};

/** The code and message of an error answer, whatever its protocol. */
export function parseError({ headers = {}, body = '' }) {
  let code;
  let message;
  try {
    const data = JSON.parse(body);
    code = typeof data?.__type === 'string' ? data.__type.split('#').pop() : undefined;
    code ??= typeof data?.code === 'string' ? data.code : undefined;
    message = data?.message ?? data?.Message ?? data?.errorMessage;
  } catch {
    code = xmlValue(body, 'Code');
    message = xmlValue(body, 'Message');
  }
  // SQS in JSON names its legacy query code; Lambda puts the type in a header.
  const query = headers['x-amzn-query-error']?.split(';')[0];
  const type = headers['x-amzn-errortype']?.split(':')[0];
  return { code: query || code || type || '', message: typeof message === 'string' ? message : '' };
}

// Encoded like the official clients (a space as "+"): AWS hashes the bytes as
// sent, and moto, the test server, rebuilds the body that way to check them.
const formEncode = (value) => uriEncode(value).replace(/%20/g, '+');
const formBody = (params) =>
  Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `${formEncode(key)}=${formEncode(String(value))}`)
    .join('&');

/**
 * @param {object} options
 * @param {{ keyId: string, secretKey: string }} options.credentials
 * @param {Function} options.request src/aws/http.js or a fake
 * @param {() => Date} options.now
 * @param {string} [options.endpoint] one URL for every service (tests, moto)
 */
export function createAwsClient({ credentials, request, now, endpoint }) {
  const base = (service, region) =>
    endpoint ? endpoint.replace(/\/+$/, '') : `https://${service}.${region}.${domainOf(region)}`;

  async function call(
    service,
    region,
    { method = 'POST', path = '/', headers = {}, body = '' },
    timeoutMs,
  ) {
    const url = new URL(`${base(service, region)}${path}`);
    const signed = sign({ method, url, headers, body }, credentials, {
      region,
      service,
      date: now(),
    });
    let response;
    try {
      response = await request(url.href, {
        method,
        headers: signed,
        body: method === 'GET' ? undefined : body,
        timeoutMs,
      });
    } catch (err) {
      const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      throw new AwsError(
        ERROR_KINDS.UNREACHABLE,
        `AWS ${service} cannot be reached${timeout ? ' (timeout)' : ''}`,
        // No connection at all: the message did not leave. A reset or a
        // timeout may come after it left.
        { timeout, refused: NOT_CONNECTED.has(err?.cause?.code) },
      );
    }
    if (response.status >= 200 && response.status < 300) {
      return response;
    }
    const { code, message } = parseError(response);
    const kind = classify(response.status, code, message);
    throw new AwsError(kind, `AWS ${service} answered ${response.status} ${code}`.trim(), {
      code,
      detail: cleanDetail(message || code || `HTTP ${response.status}`),
      // A 4xx is a refusal: the message did not leave. A 5xx may hide a success.
      refused: response.status >= 400 && response.status < 500,
    });
  }

  const query = (service, region, params, timeoutMs = SEND_TIMEOUT_MS) =>
    call(
      service,
      region,
      {
        headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
        body: formBody(params),
      },
      timeoutMs,
    );

  const sqs = (region, operation, payload, timeoutMs = SEND_TIMEOUT_MS) =>
    call(
      'sqs',
      region,
      {
        headers: {
          'content-type': 'application/x-amz-json-1.0',
          'x-amz-target': `AmazonSQS.${operation}`,
        },
        body: JSON.stringify(payload),
      },
      timeoutMs,
    );

  const functionPath = (target, suffix) =>
    `/2015-03-31/functions/${uriEncode(target.resource)}/${suffix}`;

  const attributeEntries = (attributes = {}) =>
    Object.entries(attributes).map(([name, value]) => [
      name,
      typeof value === 'number'
        ? { DataType: 'Number', StringValue: String(value) }
        : { DataType: 'String', StringValue: String(value) },
    ]);

  return {
    /** STS GetCallerIdentity: checks the key, needs no permission. */
    async callerIdentity(region) {
      const response = await query(
        'sts',
        region,
        { Action: 'GetCallerIdentity', Version: '2011-06-15' },
        CHECK_TIMEOUT_MS,
      );
      return { account: xmlValue(response.body, 'Account') ?? '' };
    },

    /** SNS Publish. @returns {Promise<{ messageId: string }>} */
    async publish(target, { message, subject, attributes, groupId, deduplicationId }) {
      const params = {
        Action: 'Publish',
        Version: '2010-03-31',
        TopicArn: target.resource,
        Message: message,
        Subject: subject,
        MessageGroupId: groupId,
        MessageDeduplicationId: deduplicationId,
      };
      attributeEntries(attributes).forEach(([name, value], index) => {
        const prefix = `MessageAttributes.entry.${index + 1}`;
        params[`${prefix}.Name`] = name;
        params[`${prefix}.Value.DataType`] = value.DataType;
        params[`${prefix}.Value.StringValue`] = value.StringValue;
      });
      const response = await query('sns', target.region, params);
      return { messageId: xmlValue(response.body, 'MessageId') ?? '' };
    },

    /** SQS SendMessage. @returns {Promise<{ messageId: string }>} */
    async sendMessage(target, { body, attributes, groupId, deduplicationId }) {
      const entries = attributeEntries(attributes);
      const payload = {
        QueueUrl: target.resource,
        MessageBody: body,
        ...(groupId ? { MessageGroupId: groupId } : {}),
        ...(deduplicationId ? { MessageDeduplicationId: deduplicationId } : {}),
        ...(entries.length > 0 ? { MessageAttributes: Object.fromEntries(entries) } : {}),
      };
      const response = await sqs(target.region, 'SendMessage', payload);
      let messageId = '';
      try {
        messageId = JSON.parse(response.body)?.MessageId ?? '';
      } catch {
        // An answer without a JSON body still means "sent".
      }
      return { messageId };
    },

    /**
     * Lambda Invoke, asynchronous (`Event`) or synchronous (`RequestResponse`).
     * @returns {Promise<{ payload?: string }>} the answer of a synchronous call
     */
    async invoke(target, { payload, sync = false }) {
      const response = await call(
        'lambda',
        target.region,
        {
          path: functionPath(target, 'invocations'),
          headers: {
            'content-type': 'application/json',
            'x-amz-invocation-type': sync ? 'RequestResponse' : 'Event',
          },
          body: payload,
        },
        sync ? SYNC_TIMEOUT_MS : SEND_TIMEOUT_MS,
      );
      const functionError = response.headers['x-amz-function-error'];
      if (functionError) {
        const { message } = parseError({ body: response.body });
        throw new AwsError(ERROR_KINDS.FUNCTION, `The Lambda function failed (${functionError})`, {
          code: functionError,
          detail: cleanDetail(message || functionError),
        });
      }
      return sync ? { payload: response.body } : {};
    },

    /** A read-only call proving the target exists and the key may reach it. */
    async check(target) {
      if (target.kind === TARGET_KINDS.SNS) {
        await query(
          'sns',
          target.region,
          { Action: 'GetTopicAttributes', Version: '2010-03-31', TopicArn: target.resource },
          CHECK_TIMEOUT_MS,
        );
      } else if (target.kind === TARGET_KINDS.SQS) {
        await sqs(
          target.region,
          'GetQueueAttributes',
          { QueueUrl: target.resource, AttributeNames: ['QueueArn'] },
          CHECK_TIMEOUT_MS,
        );
      } else {
        // DryRun: AWS checks the function and the permission to invoke it,
        // nothing runs (no extra permission to grant).
        await call(
          'lambda',
          target.region,
          {
            path: functionPath(target, 'invocations'),
            headers: { 'content-type': 'application/json', 'x-amz-invocation-type': 'DryRun' },
            body: '{}',
          },
          CHECK_TIMEOUT_MS,
        );
      }
    },
  };
}
