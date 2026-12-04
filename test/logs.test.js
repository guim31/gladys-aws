// -----------------------------------------------------------------------------
// What reaches `docker logs`: the lifecycle at info level, every message sent
// by a scene at debug level only, a failure repeated on a target once, and
// never the secret key nor its id.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENE_ACTIONS } from '../src/app.js';
import { KEY_ID, SECRET } from './helpers/fakeAws.js';
import { BASE_CONFIG, addDiscovered, createWorld } from './helpers/world.js';

/** Captures the lines of the SDK logger (console.log for debug/info, console.error for warn/error). */
function captureLogs(t) {
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = 'debug';
  const lines = [];
  const capture = (prefix, ...args) => {
    const [, level] = /\[(DEBUG|INFO|WARN|ERROR)\]/.exec(String(prefix)) ?? [];
    const text = [prefix, ...args]
      .map((arg) => (arg instanceof Error ? arg.message : String(arg)))
      .join(' ');
    lines.push({ level: level?.toLowerCase(), text });
  };
  t.mock.method(console, 'log', capture);
  t.mock.method(console, 'error', capture);
  t.after(() => {
    if (previous === undefined) {
      delete process.env.LOG_LEVEL;
    } else {
      process.env.LOG_LEVEL = previous;
    }
  });
  return {
    lines,
    at: (...levels) => lines.filter((line) => levels.includes(line.level)).map((l) => l.text),
    clear: () => lines.splice(0),
  };
}

test('a normal cycle writes nothing at info level', async (t) => {
  const logs = captureLogs(t);
  const world = await createWorld();
  t.after(() => world.app.stop());
  const devices = await addDiscovered(world);
  logs.clear();
  for (let i = 0; i < 3; i += 1) {
    const ack = await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
      target: devices[0].external_id,
      message: `Message ${i}`,
    });
    assert.equal(ack.success, true);
  }
  await world.timers.runAll(); // the 10-minute tick
  assert.deepEqual(logs.at('info', 'warn', 'error'), []);
  assert.ok(logs.at('debug').some((line) => line.includes('message sent (scene)')));
});

test('a failure repeated on a target is written once, and its end once', async (t) => {
  const logs = captureLogs(t);
  const world = await createWorld();
  t.after(() => world.app.stop());
  const devices = await addDiscovered(world);
  logs.clear();
  world.aws.down = 'ECONNREFUSED';
  for (let i = 0; i < 3; i += 1) {
    await world.fake.sceneAction(SCENE_ACTIONS.SQS, {
      target: devices[1].external_id,
      body: 'x',
    });
  }
  assert.equal(logs.at('warn', 'error').length, 1);
  world.aws.down = null;
  await world.fake.sceneAction(SCENE_ACTIONS.SQS, { target: devices[1].external_id, body: 'x' });
  assert.deepEqual(
    logs.at('info').map((line) => line.replace(/^.*\] /, '')),
    ['Target 2: messages go through again'],
  );
});

test('the daily limit reached is written once', async (t) => {
  const logs = captureLogs(t);
  const world = await createWorld({ config: { ...BASE_CONFIG, daily_limit: 1 } });
  t.after(() => world.app.stop());
  const devices = await addDiscovered(world);
  logs.clear();
  for (let i = 0; i < 4; i += 1) {
    await world.fake.sceneAction(SCENE_ACTIONS.SNS, {
      target: devices[0].external_id,
      message: 'x',
    });
  }
  assert.equal(logs.at('warn', 'error').length, 1);
  assert.match(logs.at('warn')[0], /Daily limit of 1 messages reached/);
});

test('no log line ever holds the secret key or its id', async (t) => {
  const logs = captureLogs(t);
  const world = await createWorld();
  t.after(() => world.app.stop());
  const devices = await addDiscovered(world);
  world.aws.keys.clear();
  await world.fake.sceneAction(SCENE_ACTIONS.SNS, { target: devices[0].external_id, message: 'x' });
  await world.fake.action('check_configuration', {});
  await world.fake.configUpdated({ ...BASE_CONFIG, secret_access_key: 'bad secret here' });
  const all = logs.lines.map((line) => line.text).join('\n');
  assert.ok(all.length > 0);
  for (const secret of [SECRET, KEY_ID, 'bad secret here']) {
    assert.ok(!all.includes(secret), 'a secret in the logs');
  }
});
