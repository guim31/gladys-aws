// -----------------------------------------------------------------------------
// Conformity with the Gladys core, on every target device of a realistic
// configuration (five targets of the three kinds, accents, an emoji, a very
// long name), in every feature-name language.
//
// The table (test/fixtures/gladys-feature-table.json) is extracted from the
// core code: a category/type couple missing there shows as "undefined" or
// without icon in Gladys, a poll frequency outside its list is a 400 on
// discovery, a feature without min/max is a 422 on "Add to Gladys".
// Do not loosen this test to make it pass: fix the integration.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FIFO_QUEUE, FUNCTION, KEY_ID, QUEUE, SECRET, TOPIC } from './helpers/fakeAws.js';
import { createWorld } from './helpers/world.js';

const table = JSON.parse(
  await readFile(new URL('./fixtures/gladys-feature-table.json', import.meta.url), 'utf8'),
);

for (const language of ['en', 'fr', 'de', 'es']) {
  test(`every target device follows the Gladys rules (${language})`, async (t) => {
    t.mock.method(console, 'log', () => {});
    const config = {
      language,
      access_key_id: KEY_ID,
      secret_access_key: SECRET,
      target_1_name: 'Alertes famille 🏠',
      target_1: TOPIC,
      target_2: QUEUE,
      target_3_name: 'n'.repeat(300),
      target_3: FUNCTION,
      target_4_name: 'Évènements',
      target_4: FIFO_QUEUE,
      target_5: 'notify:prod',
    };
    const world = await createWorld({ config });
    t.after(() => world.app.stop());
    const devices = world.fake.discoveredDevices;
    assert.equal(devices.length, 5);
    assert.equal(new Set(devices.map((device) => device.external_id)).size, devices.length);

    for (const device of devices) {
      const where = device.name;
      assert.ok(device.name.length > 0 && device.name.length <= 255, `${where}: name length`);
      if (device.poll_frequency === undefined) {
        assert.notEqual(device.should_poll, true, `${where}: should_poll without poll_frequency`);
      } else {
        assert.equal(device.should_poll, true, `${where}: poll_frequency without should_poll`);
        assert.ok(table.poll_frequencies_ms.includes(device.poll_frequency), `${where}: frequency`);
      }

      assert.ok(device.features.length > 0, `${where}: no feature`);
      const externalIds = new Set();
      const names = new Set();
      for (const feature of device.features) {
        const at = `${where} / ${feature.name}`;
        const pair = table.pairs[`${feature.category}/${feature.type}`];
        assert.ok(pair, `${at}: ${feature.category}/${feature.type} is not a couple Gladys knows`);
        assert.ok(
          pair.label_en && pair.label_fr && pair.icon,
          `${at}: couple without label or icon`,
        );
        assert.equal(typeof feature.min, 'number', `${at}: min must be a number`);
        assert.equal(typeof feature.max, 'number', `${at}: max must be a number`);
        assert.ok(Number.isFinite(feature.min) && Number.isFinite(feature.max), `${at}: finite`);
        assert.ok(feature.min <= feature.max, `${at}: min > max`);
        assert.equal(typeof feature.read_only, 'boolean', `${at}: read_only must be a boolean`);
        assert.equal(typeof feature.has_feedback, 'boolean', `${at}: has_feedback boolean`);
        if (feature.unit !== undefined) {
          assert.ok(table.units.includes(feature.unit), `${at}: unknown unit ${feature.unit}`);
        }
        assert.ok(!externalIds.has(feature.external_id), `${at}: duplicate external_id`);
        externalIds.add(feature.external_id);
        assert.ok(!names.has(feature.name), `${at}: duplicate feature name on the device`);
        names.add(feature.name);
      }
    }
  });
}
