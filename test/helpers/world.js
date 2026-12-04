// -----------------------------------------------------------------------------
// The integration wired to the fake Gladys of the SDK and to the fake AWS.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import {
  FIFO_QUEUE,
  FUNCTION,
  KEY_ID,
  QUEUE,
  SECRET,
  TOPIC,
  createFakeAws,
  createManualTimers,
  createMemoryStore,
} from './fakeAws.js';

export const BASE_CONFIG = {
  region: 'eu-west-3',
  access_key_id: KEY_ID,
  secret_access_key: ` ${SECRET} `,
  target_1_name: 'Family alerts',
  target_1: TOPIC,
  target_2: QUEUE,
  target_3_name: 'Notify',
  target_3: FUNCTION,
  target_5: FIFO_QUEUE,
  daily_limit: 200,
  language: 'en',
};

export async function createWorld({
  config = BASE_CONFIG,
  stored = {},
  aws = createFakeAws(),
  connect = true,
  devices,
} = {}) {
  const gladys = createFakeGladys({ config, ...(devices ? { devices } : {}) });
  const store = createMemoryStore(stored);
  const timers = createManualTimers();
  const clock = { time: new Date('2026-12-04T10:00:00Z') };
  const app = registerHandlers(gladys, {
    request: aws.request,
    store,
    now: () => new Date(clock.time),
    setTimer: timers.set,
    clearTimer: timers.clear,
    endpoint: null,
  });
  if (connect) {
    await gladys.connect();
  }
  return { gladys, fake: gladys.fake, aws, store, timers, clock, app };
}

/** The user adds every discovered device in Gladys (the SDK keeps gladys.devices). */
export async function addDiscovered(world) {
  const devices = world.fake.discoveredDevices.map((device, index) => ({
    ...device,
    id: `device-${index}`,
    selector: `aws-${index}`,
  }));
  world.fake.devices = devices;
  for (const device of devices) {
    await world.fake.deviceCreated(device);
  }
  return devices;
}
