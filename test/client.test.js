// -----------------------------------------------------------------------------
// The AWS client on the answers of moto (signature and IAM checks on) and on
// the JSON errors of the real SQS and Lambda: every answer maps to its kind.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ERROR_KINDS,
  classify,
  cleanDetail,
  createAwsClient,
  parseError,
} from '../src/aws/client.js';
import { parseTarget } from '../src/aws/targets.js';
import { AWS_JSON, FUNCTION, KEY_ID, MOTO, QUEUE, SECRET, TOPIC } from './helpers/fakeAws.js';

const kindOf = (answer) => {
  const { code, message } = parseError(answer);
  return classify(answer.status, code, message);
};

test('every captured error answer maps to its kind', () => {
  assert.equal(kindOf(MOTO['sts-invalid-key']), ERROR_KINDS.CREDENTIALS);
  assert.equal(kindOf(MOTO['sns-signature']), ERROR_KINDS.CREDENTIALS);
  assert.equal(kindOf(MOTO['sqs-signature']), ERROR_KINDS.CREDENTIALS);
  assert.equal(kindOf(MOTO['lambda-signature']), ERROR_KINDS.CREDENTIALS);
  assert.equal(kindOf(MOTO['sqs-denied']), ERROR_KINDS.DENIED);
  assert.equal(kindOf(MOTO['sns-not-found']), ERROR_KINDS.NOT_FOUND);
  assert.equal(kindOf(AWS_JSON['sqs-queue-does-not-exist']), ERROR_KINDS.NOT_FOUND);
  assert.equal(kindOf(AWS_JSON['sqs-access-denied']), ERROR_KINDS.DENIED);
  assert.equal(kindOf(AWS_JSON['lambda-not-found']), ERROR_KINDS.NOT_FOUND);
  assert.equal(kindOf(AWS_JSON['lambda-throttled']), ERROR_KINDS.THROTTLED);
  assert.equal(kindOf(AWS_JSON['sts-expired']), ERROR_KINDS.CLOCK);
  assert.equal(classify(400, 'InvalidParameter', 'x'), ERROR_KINDS.REJECTED);
  assert.equal(classify(503, '', ''), ERROR_KINDS.SERVICE);
  assert.deepEqual(parseError(AWS_JSON['sqs-queue-does-not-exist']), {
    code: 'AWS.SimpleQueueService.NonExistentQueue',
    message: 'The specified queue does not exist.',
  });
});

test('an explanation of AWS is cleaned, shortened and never holds a key id', () => {
  assert.equal(cleanDetail('Key AKIAIOSFODNN7EXAMPLE\nrefused <b>'), 'Key [key] refused b');
  assert.equal(Array.from(cleanDetail('x'.repeat(300))).length, 120);
});

function client(answer) {
  const calls = [];
  const aws = createAwsClient({
    credentials: { keyId: KEY_ID, secretKey: SECRET },
    now: () => new Date('2026-12-04T10:00:00Z'),
    request: async (url, options) => {
      calls.push({ url, ...options });
      if (answer instanceof Error) {
        throw answer;
      }
      return { headers: {}, tooLarge: false, ...answer };
    },
  });
  return { aws, calls };
}

const target = (value) => parseTarget(value, 'eu-west-3');

test('SNS Publish: a form body with the attributes, to the regional endpoint', async () => {
  const { aws, calls } = client(MOTO['sns-publish-ok']);
  const result = await aws.publish(target(TOPIC), {
    message: 'Door open & alarm',
    subject: 'Alarm',
    attributes: { room: 'hall', level: 2 },
  });
  assert.equal(result.messageId, '1995c3ba-8ea8-4a18-a98d-14f4ab02e8dd');
  const [call] = calls;
  assert.equal(call.url, 'https://sns.eu-west-3.amazonaws.com/');
  assert.equal(
    call.body,
    'Action=Publish&Version=2010-03-31&TopicArn=arn%3Aaws%3Asns%3Aeu-west-3%3A123456789012%3Agladys-alerts' +
      '&Message=Door+open+%26+alarm&Subject=Alarm' +
      '&MessageAttributes.entry.1.Name=room&MessageAttributes.entry.1.Value.DataType=String' +
      '&MessageAttributes.entry.1.Value.StringValue=hall' +
      '&MessageAttributes.entry.2.Name=level&MessageAttributes.entry.2.Value.DataType=Number' +
      '&MessageAttributes.entry.2.Value.StringValue=2',
  );
  assert.match(call.headers.authorization, /\/eu-west-3\/sns\/aws4_request/);
  assert.ok(!JSON.stringify(call).includes(SECRET));
});

test('SQS SendMessage in AWS JSON 1.0, with the FIFO fields', async () => {
  const { aws, calls } = client(MOTO['sqs-send-ok']);
  await aws.sendMessage(target(QUEUE), {
    body: '{"a":1}',
    attributes: { n: 1.5 },
    groupId: 'g',
    deduplicationId: 'd',
  });
  assert.equal(calls[0].url, 'https://sqs.eu-west-3.amazonaws.com/');
  assert.equal(calls[0].headers['x-amz-target'], 'AmazonSQS.SendMessage');
  assert.deepEqual(JSON.parse(calls[0].body), {
    QueueUrl: QUEUE,
    MessageBody: '{"a":1}',
    MessageGroupId: 'g',
    MessageDeduplicationId: 'd',
    MessageAttributes: { n: { DataType: 'Number', StringValue: '1.5' } },
  });
});

test('Lambda Invoke: the ARN encoded in the path, Event by default', async () => {
  const { aws, calls } = client(MOTO['lambda-event-ok']);
  assert.deepEqual(await aws.invoke(target(FUNCTION), { payload: '{}' }), {});
  assert.equal(
    calls[0].url,
    'https://lambda.eu-west-3.amazonaws.com/2015-03-31/functions/arn%3Aaws%3Alambda%3Aeu-west-3%3A123456789012%3Afunction%3Agladys-notify/invocations',
  );
  assert.equal(calls[0].headers['x-amz-invocation-type'], 'Event');
});

test('a function that fails is an error, with its message', async () => {
  const { aws } = client(AWS_JSON['lambda-function-error']);
  await assert.rejects(aws.invoke(target(FUNCTION), { payload: '{}', sync: true }), {
    kind: ERROR_KINDS.FUNCTION,
    detail: 'door sensor offline',
    refused: false,
  });
});

test('a refusal says nothing left; a timeout or a 5xx may hide a message that left', async () => {
  await assert.rejects(client(MOTO['sqs-denied']).aws.sendMessage(target(QUEUE), { body: 'x' }), {
    kind: ERROR_KINDS.DENIED,
    refused: true,
  });
  await assert.rejects(
    client({ status: 503, body: '' }).aws.sendMessage(target(QUEUE), { body: 'x' }),
    { kind: ERROR_KINDS.SERVICE, refused: false },
  );
  const timeout = Object.assign(new Error('aborted'), { name: 'TimeoutError' });
  await assert.rejects(client(timeout).aws.publish(target(TOPIC), { message: 'x' }), {
    kind: ERROR_KINDS.UNREACHABLE,
    refused: false,
    timeout: true,
  });
  const dns = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  await assert.rejects(client(dns).aws.publish(target(TOPIC), { message: 'x' }), {
    kind: ERROR_KINDS.UNREACHABLE,
    refused: true,
  });
});

test('one attempt only, never a retry', async () => {
  const { aws, calls } = client({ status: 500, body: '' });
  await assert.rejects(aws.publish(target(TOPIC), { message: 'x' }));
  assert.equal(calls.length, 1);
});
