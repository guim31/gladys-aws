// -----------------------------------------------------------------------------
// An in-memory AWS, answering like moto did in the Docker test (the answers of
// test/fixtures/moto-answers.json): the request function of src/aws/http.js,
// replaced. It knows one IAM key, a few topics, queues and functions, and
// records what it receives. `next` forces the answer of the next calls.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

export const KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
export const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
export const ACCOUNT = '123456789012';
export const TOPIC = `arn:aws:sns:eu-west-3:${ACCOUNT}:gladys-alerts`;
export const FIFO_TOPIC = `arn:aws:sns:eu-west-3:${ACCOUNT}:gladys-alerts.fifo`;
export const QUEUE = `https://sqs.eu-west-3.amazonaws.com/${ACCOUNT}/gladys-events`;
export const FIFO_QUEUE = `https://sqs.eu-west-3.amazonaws.com/${ACCOUNT}/gladys-events.fifo`;
export const FUNCTION = `arn:aws:lambda:eu-west-3:${ACCOUNT}:function:gladys-notify`;

export const MOTO = JSON.parse(
  readFileSync(new URL('../fixtures/moto-answers.json', import.meta.url), 'utf8'),
);
export const AWS_JSON = JSON.parse(
  readFileSync(new URL('../fixtures/aws-json-errors.json', import.meta.url), 'utf8'),
);

const decodeForm = (body) =>
  Object.fromEntries(
    body
      .split('&')
      .filter(Boolean)
      .map((pair) => pair.split('=').map((part) => decodeURIComponent(part.replace(/\+/g, ' ')))),
  );

const answer = ({ status, headers, body }) => ({
  status,
  headers: { ...headers },
  body,
  tooLarge: false,
});

export function createFakeAws() {
  const fake = {
    keys: new Map([[KEY_ID, SECRET]]),
    topics: new Set([TOPIC, FIFO_TOPIC]),
    queues: new Set([QUEUE, FIFO_QUEUE]),
    functions: new Set([FUNCTION, 'gladys-notify']),
    /** What reached AWS: `{ service, action, params }`. */
    received: [],
    /** Every request: `{ url, method, headers, body }`. */
    calls: [],
    down: null, // a network error code for every call
    timeout: false, // every call times out
    next: [], // answers forced on the next calls, in order
    async request(url, options = {}) {
      fake.calls.push({ url, ...options });
      if (fake.timeout) {
        throw Object.assign(new Error('The operation was aborted due to timeout'), {
          name: 'TimeoutError',
        });
      }
      if (fake.down) {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: fake.down } });
      }
      const { hostname, pathname } = new URL(url);
      const [service, region] = hostname.split('.');
      const credential = /Credential=([^/]+)\/\d{8}\/([^/]+)\/([^/]+)\//.exec(
        options.headers?.authorization ?? '',
      );
      if (!credential || !fake.keys.has(credential[1])) {
        return answer(MOTO['sts-invalid-key']);
      }
      if (credential[2] !== region || credential[3] !== service) {
        return answer(MOTO['sns-signature']);
      }
      if (fake.next.length > 0) {
        return answer(fake.next.shift());
      }
      if (service === 'sts' || service === 'sns') {
        const params = decodeForm(options.body ?? '');
        fake.received.push({ service, action: params.Action, params });
        if (service === 'sts') {
          return answer(MOTO['sts-ok']);
        }
        if (!fake.topics.has(params.TopicArn)) {
          return answer(MOTO['sns-not-found']);
        }
        return answer(MOTO['sns-publish-ok']);
      }
      if (service === 'sqs') {
        const action = options.headers['x-amz-target'].replace('AmazonSQS.', '');
        const params = JSON.parse(options.body);
        fake.received.push({ service, action, params });
        if (!fake.queues.has(params.QueueUrl)) {
          return answer(AWS_JSON['sqs-queue-does-not-exist']);
        }
        return answer(
          action === 'SendMessage'
            ? MOTO['sqs-send-ok']
            : {
                status: 200,
                headers: { 'content-type': 'application/x-amz-json-1.0' },
                body: '{"Attributes": {}}',
              },
        );
      }
      if (service === 'lambda') {
        const name = decodeURIComponent(pathname.split('/')[3]);
        const type = options.headers['x-amz-invocation-type'];
        fake.received.push({ service, action: type, params: { name, payload: options.body } });
        if (!fake.functions.has(name)) {
          return answer(AWS_JSON['lambda-not-found']);
        }
        if (type === 'DryRun') {
          return { status: 204, headers: {}, body: '', tooLarge: false };
        }
        if (type === 'RequestResponse') {
          return answer({ ...MOTO['lambda-sync-ok'], body: options.body });
        }
        return answer(MOTO['lambda-event-ok']);
      }
      return { status: 404, headers: {}, body: '', tooLarge: false };
    },
    /** The messages that reached AWS (no STS, no checks). */
    get sent() {
      return fake.received.filter((item) =>
        ['Publish', 'SendMessage', 'Event', 'RequestResponse'].includes(item.action),
      );
    },
  };
  return fake;
}

/** A store in memory, in place of /data. */
export function createMemoryStore(initial = {}) {
  const store = {
    data: structuredClone(initial),
    async load() {
      return structuredClone(store.data);
    },
    async save(data) {
      store.data = structuredClone(data);
    },
  };
  return store;
}

/** Timers run by hand. */
export function createManualTimers() {
  const timers = {
    pending: [],
    set(callback, delay) {
      const timer = { callback, delay };
      timers.pending.push(timer);
      return timer;
    },
    clear(timer) {
      timers.pending = timers.pending.filter((item) => item !== timer);
    },
    /** Runs the timers pending now (not the ones they schedule). */
    async runAll() {
      const due = timers.pending;
      timers.pending = [];
      for (const timer of due) {
        await timer.callback();
      }
      // Let the promise chains of the callbacks settle.
      for (let i = 0; i < 20; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
  return timers;
}
