// -----------------------------------------------------------------------------
// What a user can paste as a target, and what is refused.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTarget } from '../src/aws/targets.js';

const parse = (value) => parseTarget(value, 'eu-west-3');

test('SNS topics, standard and FIFO, keep the region of their ARN', () => {
  assert.deepEqual(parse(' arn:aws:sns:us-east-1:123456789012:alerts '), {
    kind: 'sns',
    region: 'us-east-1',
    resource: 'arn:aws:sns:us-east-1:123456789012:alerts',
    label: 'alerts',
    fifo: false,
  });
  assert.equal(parse('arn:aws:sns:eu-west-3:123456789012:alerts.fifo').fifo, true);
});

test('SQS queues by URL (current and legacy hosts) or by ARN', () => {
  assert.deepEqual(parse('https://sqs.eu-central-1.amazonaws.com/123456789012/events.fifo'), {
    kind: 'sqs',
    region: 'eu-central-1',
    resource: 'https://sqs.eu-central-1.amazonaws.com/123456789012/events.fifo',
    label: 'events.fifo',
    fifo: true,
  });
  assert.equal(parse('https://eu-west-1.queue.amazonaws.com/123456789012/q').region, 'eu-west-1');
  assert.equal(parse('https://queue.amazonaws.com/123456789012/q').region, 'us-east-1');
  assert.equal(
    parse('https://vpce-0a1b2c3d-abcdefgh.sqs.us-east-1.vpce.amazonaws.com/123456789012/q').region,
    'us-east-1',
  );
  assert.equal(
    parse('arn:aws:sqs:sa-east-1:123456789012:events').resource,
    'https://sqs.sa-east-1.amazonaws.com/123456789012/events',
  );
  assert.equal(
    parse('arn:aws-cn:sqs:cn-north-1:123456789012:e').resource,
    'https://sqs.cn-north-1.amazonaws.com.cn/123456789012/e',
  );
});

test('Lambda functions by ARN, partial ARN or name, with a version or alias', () => {
  assert.deepEqual(parse('arn:aws:lambda:us-west-2:123456789012:function:notify:prod'), {
    kind: 'lambda',
    region: 'us-west-2',
    resource: 'arn:aws:lambda:us-west-2:123456789012:function:notify:prod',
    label: 'notify',
    fifo: false,
  });
  assert.equal(parse('notify').region, 'eu-west-3');
  assert.equal(parse('notify:$LATEST').label, 'notify');
  assert.equal(parse('123456789012:function:notify').label, 'notify');
});

test('anything else is refused', () => {
  for (const value of [
    '',
    'arn:aws:s3:::bucket',
    'arn:aws:sns:eu-west-3:1234:alerts',
    'https://sqs.eu-west-3.amazonaws.com/123456789012',
    'https://sqs.eu-west-3.amazonaws.com/123456789012/q?x=1',
    'https://user:pw@sqs.eu-west-3.amazonaws.com/123456789012/q',
    'ftp://sqs.eu-west-3.amazonaws.com/123456789012/q',
    'my function',
    'a'.repeat(65),
    undefined,
  ]) {
    assert.equal(parse(value), null, String(value));
  }
});
