// -----------------------------------------------------------------------------
// The whole integration against the fake Gladys of the SDK and an in-memory
// AWS answering like moto.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import {
  ACTION_KEY,
  DAY_MS,
  SCENE_ACTIONS,
  SCENE_TRIGGERS,
  TICK_MS,
  TRIGGER_WINDOW_MS,
  lambdaPayload,
  parseAttributes,
  snsSubject,
} from '../src/app.js';
import { FEATURES } from '../src/devices.js';
import { ERROR_TEXT } from '../src/texts.js';
import { SEND_ACTION, WIDGET_KEY } from '../src/widgets.js';
import {
  AWS_JSON,
  FIFO_QUEUE,
  FUNCTION,
  KEY_ID,
  MOTO,
  QUEUE,
  SECRET,
  TOPIC,
} from './helpers/fakeAws.js';
import { BASE_CONFIG, addDiscovered, createWorld } from './helpers/world.js';

const quiet = (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
};

const featureId = (world, slot, key) =>
  world.gladys.externalIds('target', String(slot)).feature(key);
const deviceId = (world, slot) => world.gladys.externalIds('target', String(slot)).device;

async function ready(t, options) {
  quiet(t);
  const world = await createWorld(options);
  t.after(() => world.app.stop());
  const devices = await addDiscovered(world);
  return { world, devices };
}

test('connecting checks the key and publishes one device per target', async (t) => {
  quiet(t);
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  assert.deepEqual(
    world.fake.discoveredDevices.map((device) => [device.name, device.params[1].value]),
    [
      ['Family alerts', 'sns'],
      ['gladys-events', 'sqs'],
      ['Notify', 'lambda'],
      ['gladys-events.fifo', 'sqs'],
    ],
  );
  assert.deepEqual(
    world.aws.received.map((item) => item.action),
    ['GetCallerIdentity'],
    'nothing sent to check the key',
  );
});

test('without a key, the status asks for one and the actions fail in red', async (t) => {
  quiet(t);
  const world = await createWorld({ config: { target_1: TOPIC, language: 'fr' } });
  t.after(() => world.app.stop());
  assert.deepEqual(world.fake.connectionStatus, { connected: false, message: ERROR_TEXT.no_key });
  let ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Aucune clé d'accès AWS/);
  const devices = await addDiscovered(world);
  ack = await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
    target: devices[0].external_id,
    message: 'x',
  });
  assert.equal(ack.success, false);
  assert.equal(world.aws.calls.length, 0);
});

test('a target that is neither a topic, a queue nor a function turns the status red', async (t) => {
  quiet(t);
  const world = await createWorld({
    config: { ...BASE_CONFIG, target_4_name: 'Bucket', target_4: 'arn:aws:s3:::bucket' },
  });
  t.after(() => world.app.stop());
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: {
      en: `${ERROR_TEXT.bad_target.en} Bucket`,
      fr: `${ERROR_TEXT.bad_target.fr} Bucket`,
      de: `${ERROR_TEXT.bad_target.de} Bucket`,
      es: `${ERROR_TEXT.bad_target.es} Bucket`,
    },
  });
  assert.equal(world.fake.discoveredDevices.length, 4);
});

test('a key AWS refuses turns the status red, a corrected one green again', async (t) => {
  quiet(t);
  const world = await createWorld({
    config: { ...BASE_CONFIG, access_key_id: 'AKIAAAAAAAAAAAAAAAAA' },
  });
  t.after(() => world.app.stop());
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.credentials,
  });
  await world.fake.configUpdated({ ...BASE_CONFIG });
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
  await world.fake.configUpdated({ ...BASE_CONFIG, secret_access_key: 'has a space in it!' });
  assert.deepEqual(world.fake.connectionStatus, { connected: false, message: ERROR_TEXT.bad_key });
});

test('sns_publish: message, subject without accents and attributes reach SNS', async (t) => {
  const { world, devices } = await ready(t);
  const ack = await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
    target: devices[0].external_id,
    message: 'Porte du garage ouverte à 22 h',
    subject: '  Alerte\ngarage  ',
    attributes: '{"room": "garage", "level": 2}',
  });
  assert.equal(ack.success, true);
  const [sent] = world.aws.sent;
  assert.equal(sent.params.TopicArn, TOPIC);
  assert.equal(sent.params.Message, 'Porte du garage ouverte à 22 h');
  assert.equal(sent.params.Subject, 'Alerte garage');
  assert.equal(sent.params['MessageAttributes.entry.2.Value.DataType'], 'Number');
  assert.equal(world.fake.lastState(featureId(world, 1, FEATURES.SENT)), 1);
  assert.equal(world.fake.lastState(featureId(world, 1, FEATURES.RESULT)), 'Sent');
  assert.match(world.fake.lastState(featureId(world, 1, FEATURES.LAST_SENT)), /04\/12\/2026/);
  assert.equal(world.store.data.sends.length, 1);
});

test('sns_publish: the fields and the target are checked, in red', async (t) => {
  const { world, devices } = await ready(t);
  const send = (fields) =>
    world.fake.sceneAction(SCENE_ACTIONS.SNS, { target: devices[0].external_id, ...fields });
  let ack = await send({ message: '  ' });
  assert.equal(ack.success, false);
  assert.equal(ack.error.fr, 'Écrivez un message à envoyer');
  ack = await send({ message: 'x', attributes: '[1, 2]' });
  assert.equal(ack.success, false);
  assert.match(ack.error.de, /JSON-Objekt/);
  ack = await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
    target: devices[1].external_id,
    message: 'x',
  });
  assert.equal(ack.success, false);
  assert.equal(ack.error.es, 'Este destino no es un tema SNS');
  ack = await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
    target: deviceId(world, 4),
    message: 'x',
  });
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /no longer in the configuration/);
  assert.equal(world.aws.sent.length, 0);
});

test('sqs_send: a standard queue gets the body, a FIFO queue a group and a fresh deduplication id', async (t) => {
  const { world, devices } = await ready(t);
  let ack = await world.fake.sceneAction(SCENE_ACTIONS.SQS, {
    target: devices[1].external_id,
    body: '{"event":"doorbell"}',
    group_id: 'ignored',
  });
  assert.equal(ack.success, true);
  assert.deepEqual(world.aws.sent[0].params, {
    QueueUrl: QUEUE,
    MessageBody: '{"event":"doorbell"}',
  });
  for (let i = 0; i < 2; i += 1) {
    ack = await world.fake.sceneAction(SCENE_ACTIONS.SQS, {
      target: devices[3].external_id,
      body: 'same body',
    });
    assert.equal(ack.success, true);
  }
  const [a, b] = world.aws.sent.slice(1).map((item) => item.params);
  assert.equal(a.QueueUrl, FIFO_QUEUE);
  assert.equal(a.MessageGroupId, 'gladys');
  assert.notEqual(a.MessageDeduplicationId, b.MessageDeduplicationId);
  ack = await world.fake.sceneAction(SCENE_ACTIONS.SQS, {
    target: devices[3].external_id,
    body: 'x',
    group_id: 'kitchen',
    deduplication_id: 'once',
  });
  assert.equal(ack.success, true);
  assert.equal(world.aws.sent[3].params.MessageGroupId, 'kitchen');
  assert.equal(world.aws.sent[3].params.MessageDeduplicationId, 'once');
  ack = await world.fake.sceneAction(SCENE_ACTIONS.SQS, {
    target: devices[3].external_id,
    body: 'x',
    group_id: 'with space',
  });
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /group ID/);
});

test('lambda_invoke: Event by default, the answer of a synchronous call shown', async (t) => {
  const { world, devices } = await ready(t);
  let ack = await world.fake.sceneAction(SCENE_ACTIONS.LAMBDA, {
    target: devices[2].external_id,
    payload: 'Doorbell rang',
  });
  assert.equal(ack.success, true);
  assert.deepEqual(world.aws.sent[0], {
    service: 'lambda',
    action: 'Event',
    params: { name: FUNCTION, payload: '{"message":"Doorbell rang"}' },
  });
  // The scene action gives no message back: the widget form shows it.
  ack = await world.fake.widgetAction(
    WIDGET_KEY,
    SEND_ACTION,
    {},
    { values: { target: '3', message: '{"door":"open"}' } },
  );
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.en, 'Function "Notify" invoked.');
  ack = await world.fake.sceneAction(SCENE_ACTIONS.LAMBDA, {
    target: devices[2].external_id,
    payload: '{"door":"open"}',
    invocation_type: 'request_response',
  });
  assert.equal(ack.success, true);
  assert.equal(world.aws.sent[2].action, 'RequestResponse');
});

test('a Lambda function that fails: red, with its message, and the trigger', async (t) => {
  const { world, devices } = await ready(t);
  world.aws.next.push(AWS_JSON['lambda-function-error']);
  const ack = await world.fake.sceneAction(SCENE_ACTIONS.LAMBDA, {
    target: devices[2].external_id,
    invocation_type: 'request_response',
  });
  assert.equal(ack.success, false);
  assert.equal(
    ack.error.fr,
    'Non envoyé à « Notify » : la fonction Lambda a échoué (door sensor offline).',
  );
  assert.deepEqual(world.fake.sceneEvents, [
    {
      key: SCENE_TRIGGERS.FAILED,
      data: {
        target: devices[2].external_id,
        target_name: 'Notify',
        reason: 'function',
        error: 'the Lambda function failed (door sensor offline)',
      },
    },
  ]);
  // It ran: counted.
  assert.equal(world.fake.lastState(featureId(world, 3, FEATURES.SENT)), 1);
});

test('the daily limit stops the messages, and frees them 24 hours later', async (t) => {
  const { world, devices } = await ready(t, { config: { ...BASE_CONFIG, daily_limit: 2 } });
  const send = () =>
    world.fake.sceneAction(SCENE_ACTIONS.SNS, { target: devices[0].external_id, message: 'x' });
  assert.equal((await send()).success, true);
  world.clock.time = new Date(world.clock.time.getTime() + 60 * 60 * 1000);
  assert.equal((await send()).success, true);
  const ack = await send();
  assert.equal(ack.success, false);
  assert.equal(
    ack.error.en,
    'Not sent to "Family alerts": the daily limit of the integration is reached (2/2 in 24 h).',
  );
  assert.equal(world.aws.sent.length, 2);
  assert.equal(world.fake.sceneEvents.at(-1).data.reason, 'limit');
  // The first message leaves the window: one is free again.
  world.clock.time = new Date(world.clock.time.getTime() + DAY_MS - 30 * 60 * 1000);
  await world.timers.runAll();
  assert.equal(world.fake.lastState(featureId(world, 1, FEATURES.SENT)), 1);
  assert.equal((await send()).success, true);
  assert.equal((await send()).success, false);
});

test('a refusal of AWS is not counted, a 5xx or a timeout is', async (t) => {
  const { world, devices } = await ready(t);
  const send = () =>
    world.fake.sceneAction(SCENE_ACTIONS.SQS, { target: devices[1].external_id, body: 'x' });
  world.aws.next.push(MOTO['sqs-denied']);
  let ack = await send();
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /IAM policy/);
  assert.equal(world.app.sends.length, 0);
  world.aws.down = 'ENOTFOUND';
  ack = await send();
  assert.match(ack.error.en, /cannot be reached/);
  assert.equal(world.app.sends.length, 0);
  world.aws.down = null;
  world.aws.next.push({ status: 503, headers: {}, body: '' });
  await send();
  assert.equal(world.app.sends.length, 1);
  world.aws.timeout = true;
  await send();
  assert.equal(world.app.sends.length, 2);
  // A network failure is said on the target, not on the integration status.
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('a key refused while sending turns the status red; the trigger waits 15 minutes', async (t) => {
  const { world, devices } = await ready(t);
  const send = () =>
    world.fake.sceneAction(SCENE_ACTIONS.SNS, { target: devices[0].external_id, message: 'x' });
  world.aws.next.push(MOTO['sns-signature'], MOTO['sns-signature']);
  await send();
  assert.deepEqual(world.fake.connectionStatus, {
    connected: false,
    message: ERROR_TEXT.credentials,
  });
  await send();
  assert.equal(world.fake.sceneEvents.length, 1);
  world.clock.time = new Date(world.clock.time.getTime() + TRIGGER_WINDOW_MS);
  world.aws.next.push(MOTO['sns-signature']);
  await send();
  assert.equal(world.fake.sceneEvents.length, 2);
  assert.equal(world.fake.sceneEvents[1].data.reason, 'credentials');
  assert.equal((await send()).success, true);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('check_configuration: the key and every target, read-only', async (t) => {
  quiet(t);
  const world = await createWorld();
  t.after(() => world.app.stop());
  let ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, true);
  assert.equal(
    ack.data.message.en,
    'Access key accepted (account 123456789012). Reachable: Family alerts, gladys-events, Notify and gladys-events.fifo.',
  );
  assert.deepEqual(
    world.aws.received.map((item) => item.action),
    [
      'GetCallerIdentity', // on connection
      'GetCallerIdentity',
      'GetTopicAttributes',
      'GetQueueAttributes',
      'DryRun',
      'GetQueueAttributes',
    ],
  );
  assert.equal(world.aws.sent.length, 0);
  world.aws.functions.clear();
  ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /« Notify » : AWS ne connaît pas cette cible/);
  assert.match(ack.error.fr, /Joignables : Family alerts, gladys-events et gladys-events\.fifo\.$/);
  world.aws.keys.clear();
  ack = await world.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.equal(ack.error.en, ERROR_TEXT.credentials.en);
});

test('the widget shows the count, the targets, and its form sends', async (t) => {
  const { world, devices } = await ready(t, { config: { ...BASE_CONFIG, daily_limit: 5 } });
  world.fake.devices = [{ ...devices[0], name: 'Alerts (renamed)' }, ...devices.slice(1)];
  await world.fake.deviceUpdated(world.fake.devices[0]);
  let ack = await world.fake.widgetAction(
    WIDGET_KEY,
    SEND_ACTION,
    {},
    { values: { target: '1', message: 'Dinner is ready' } },
  );
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.en, 'Message published to "Alerts (renamed)".');
  ack = await world.fake.widgetAction(
    WIDGET_KEY,
    SEND_ACTION,
    {},
    { values: { target: '2', message: 'Hi' } },
  );
  assert.equal(ack.data.message.fr, 'Message envoyé dans la file « gladys-events ».');
  ack = await world.fake.widgetAction(
    WIDGET_KEY,
    SEND_ACTION,
    {},
    { values: { target: '2', message: '' } },
  );
  assert.equal(ack.success, false);

  const widget = await world.fake.widgetGet(WIDGET_KEY, { language: 'en' });
  assert.deepEqual(validateWidgetContent(widget.data.content), []);
  const [status, button] = widget.data.content.components;
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value.replace(/\d\d:\d\d/, 'hh:mm')]),
    [
      ['Messages in 24 h', '2/5'],
      ['Alerts (renamed)', 'Sent hh:mm'],
      ['gladys-events', 'Sent hh:mm'],
      ['Notify', 'Never'],
      ['gladys-events.fifo', 'Never'],
    ],
  );
  assert.deepEqual(
    button.action.fields[0].options.map((option) => option.value),
    ['1', '2', '3', '5'],
  );
  const hidden = await world.fake.widgetGet(WIDGET_KEY, {
    language: 'fr',
    settings: { show_count: false, show_send_button: false },
  });
  assert.equal(hidden.data.content.components.length, 1);
  assert.equal(hidden.data.content.components[0].items.length, 4);
});

test('the widget without any target asks for one', async (t) => {
  quiet(t);
  const world = await createWorld({ config: { language: 'de' } });
  t.after(() => world.app.stop());
  const widget = await world.fake.widgetGet(WIDGET_KEY, { language: 'de' });
  assert.deepEqual(validateWidgetContent(widget.data.content), []);
  assert.match(JSON.stringify(widget.data.content), /Zugriffsschlüssel/);
});

test('states are republished when a device is added, and the counts every 10 minutes', async (t) => {
  quiet(t);
  const time = new Date('2026-12-04T10:00:00Z').getTime();
  const world = await createWorld({
    stored: {
      sends: [
        { t: time - DAY_MS + 5 * 60 * 1000, slot: 1 },
        { t: time - 60 * 1000, slot: 1 },
        { t: time - DAY_MS - 1, slot: 2 },
      ],
    },
  });
  t.after(() => world.app.stop());
  assert.equal(world.fake.states.length, 0, 'nothing added yet');
  await addDiscovered(world);
  assert.equal(world.fake.lastState(featureId(world, 1, FEATURES.SENT)), 2);
  assert.equal(world.fake.lastState(featureId(world, 2, FEATURES.SENT)), 0);
  assert.equal(world.fake.lastState(featureId(world, 2, FEATURES.RESULT)), 'Never');
  const tick = world.timers.pending.find((timer) => timer.delay === TICK_MS);
  assert.ok(tick, 'a 10-minute tick is scheduled');
  world.clock.time = new Date(time + TICK_MS);
  await world.timers.runAll();
  assert.equal(world.fake.lastState(featureId(world, 1, FEATURES.SENT)), 1);
  assert.equal(world.store.data.sends.length, 1);
  assert.ok(
    world.timers.pending.some((timer) => timer.delay === TICK_MS),
    'rescheduled',
  );
});

test('a target changed in the configuration forgets the outcome of the previous one', async (t) => {
  quiet(t);
  const world = await createWorld({
    stored: {
      targets: {
        1: { result: { ok: false, kind: 'not_found', at: '2026-12-03T08:00:00Z' }, target: 'old' },
      },
    },
  });
  t.after(() => world.app.stop());
  assert.equal(world.store.data.targets['1'], undefined);
});

test('the secret only enters the signature: never sent to Gladys, stored or in a URL', async (t) => {
  const { world, devices } = await ready(t);
  await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
    target: devices[0].external_id,
    message: 'x',
  });
  await world.fake.action(ACTION_KEY, {});
  assert.ok(!JSON.stringify(world.fake.requests).includes(SECRET));
  assert.ok(!JSON.stringify(world.fake.requests).includes(KEY_ID));
  assert.ok(!JSON.stringify(world.store.data).includes(SECRET));
  assert.ok(!JSON.stringify(world.aws.calls).includes(SECRET));
});

test('the helpers of the fields', () => {
  assert.deepEqual(parseAttributes(' {"a": "x", "b": 1, "c": true} '), { a: 'x', b: 1, c: 'true' });
  for (const bad of ['x', '[]', '{"a": null}', '{"a": ""}', '{"AWS.x": "1"}', '{"a..b": "1"}']) {
    assert.throws(() => parseAttributes(bad), { field: 'attributes' }, bad);
  }
  assert.throws(() =>
    parseAttributes(
      JSON.stringify(Object.fromEntries([...Array(11).keys()].map((i) => [`k${i}`, i]))),
    ),
  );
  assert.equal(snsSubject('Température élevée — salon ✓'), 'Temperature elevee salon');
  assert.equal(snsSubject('x'.repeat(150)).length, 99);
  assert.deepEqual(parseAttributes('{"AWS.SNS.SMS.SMSType": "Transactional"}', { sns: true }), {
    'AWS.SNS.SMS.SMSType': 'Transactional',
  });
  assert.throws(() => parseAttributes('{"AWS.SNS.SMS.SMSType": "x"}'), { field: 'attributes' });
  assert.equal(lambdaPayload(''), '{}');
  assert.equal(lambdaPayload('[1]'), '[1]');
  assert.equal(lambdaPayload('say "hi"'), '{"message":"say \\"hi\\""}');
});

test('a lone surrogate in a scene variable is replaced, the message still leaves', async (t) => {
  const { world, devices } = await ready(t);
  const ack = await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
    target: devices[0].external_id,
    message: 'Cut emoji \ud83d',
  });
  assert.equal(ack.success, true);
  assert.equal(world.aws.sent[0].params.Message, 'Cut emoji \ufffd');
});

test('a key refused in another region stays on that target', async (t) => {
  const other = 'arn:aws:sns:ap-east-2:123456789012:far';
  const { world, devices } = await ready(t, { config: { ...BASE_CONFIG, target_4: other } });
  world.aws.next.push(MOTO['sts-invalid-key']);
  const ack = await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
    target: devices.find((device) => device.name === 'far').external_id,
    message: 'x',
  });
  assert.equal(ack.success, false);
  assert.deepEqual(world.fake.connectionStatus, { connected: true });
});

test('a target replaced in a slot starts its own count', async (t) => {
  const { world, devices } = await ready(t);
  await world.fake.sceneAction(SCENE_ACTIONS.SNS, { target: devices[0].external_id, message: 'x' });
  assert.equal(world.fake.lastState(featureId(world, 1, FEATURES.SENT)), 1);
  await world.fake.configUpdated({ ...BASE_CONFIG, target_1: `${TOPIC}-2` });
  assert.equal(world.fake.lastState(featureId(world, 1, FEATURES.SENT)), 0);
  assert.equal(world.app.sends.length, 1, 'still in the daily limit');
});
