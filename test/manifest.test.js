// -----------------------------------------------------------------------------
// Consistency checks between `gladys-assistant-integration.json` and the code.
// The manifest is validated by the store indexer, but nothing there can know
// which handlers the code actually registers — these tests keep both in sync.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ACTION_KEY, SCENE_ACTIONS, SCENE_TRIGGERS, registerHandlers } from '../src/app.js';
import { ERROR_KINDS } from '../src/aws/client.js';
import { SEND_ACTION, WIDGET_KEY } from '../src/widgets.js';
import { DEFAULT_CONFIG, REGIONS, TARGET_SLOTS, nameKey, targetKey } from '../src/config.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

// Every list of form fields the manifest can declare (same field grammar).
const allFields = [
  ...(manifest.config_schema ?? []),
  ...(manifest.contact_schema ?? []),
  ...[
    ...(manifest.actions ?? []),
    ...(manifest.scene_triggers ?? []),
    ...(manifest.scene_actions ?? []),
  ].flatMap((item) => item.fields ?? []),
  ...(manifest.widgets ?? []).flatMap((widget) => widget.settings ?? []),
];

// The handlers the code registers, read from a fake Gladys.
const registered = { actions: [], sceneActions: [], widgets: [] };
{
  const gladys = createFakeGladys();
  const spy = (method, list) => {
    const original = gladys[method].bind(gladys);
    gladys[method] = (key, ...rest) => {
      list.push(key);
      return original(key, ...rest);
    };
  };
  spy('onAction', registered.actions);
  spy('onSceneAction', registered.sceneActions);
  spy('onWidgetGet', registered.widgets);
  registerHandlers(gladys, {
    request: async () => ({ status: 404, headers: {}, body: '' }),
    store: { load: async () => ({}), save: async () => {} },
  });
}

// Manifest fields older Gladys releases reject as unknown, with the first
// release accepting them. The store validator refuses a manifest whose
// `gladys_version` minimum is lower: these tests catch it before a release.
const CAPABILITY_FIELDS = ['scene_triggers', 'scene_actions', 'widgets'];
const CAPABILITY_MIN_GLADYS_VERSION = [5, 1, 0];
const CATEGORIES_MIN_GLADYS_VERSION = [4, 86, 0];

const keysOf = (list) => (list ?? []).map((entry) => entry.key);

// Minimum version of the manifest `gladys_version` range, e.g. [5, 1, 0].
function minGladysVersion() {
  const match = manifest.gladys_version.match(/>=\s*(\d+)\.(\d+)\.(\d+)/);
  assert.ok(match, 'gladys_version must declare a minimum version');
  return match.slice(1).map(Number);
}

function isAtLeast(version, required) {
  for (let i = 0; i < required.length; i += 1) {
    if (version[i] !== required[i]) {
      return version[i] > required[i];
    }
  }
  return true;
}

test('every manifest action has a registered handler, and vice versa', () => {
  assert.deepEqual(keysOf(manifest.actions).sort(), [...registered.actions].sort());
  assert.ok(registered.actions.includes(ACTION_KEY));
});

test('declaring catalog categories requires Gladys >= 4.86.0', () => {
  // The store vocabulary itself is checked by the store validator (unknown
  // keys are dropped with a warning there) — what this test pins is the
  // coupling rule: older cores reject any unknown manifest field, so a
  // manifest declaring `categories` must not claim compatibility below the
  // first release that accepts it.
  assert.ok(manifest.categories.length >= 1 && manifest.categories.length <= 3);
  assert.ok(
    isAtLeast(minGladysVersion(), CATEGORIES_MIN_GLADYS_VERSION),
    `categories requires gladys_version >= 4.86.0, got "${manifest.gladys_version}"`,
  );
});

test('declaring scene triggers, scene actions or widgets requires Gladys >= 5.1.0', () => {
  const declared = CAPABILITY_FIELDS.filter((field) => manifest[field] !== undefined);
  assert.ok(declared.length > 0, 'the integration declares capability fields');
  assert.ok(
    isAtLeast(minGladysVersion(), CAPABILITY_MIN_GLADYS_VERSION),
    `${declared.join(', ')} requires gladys_version >= 5.1.0, got "${manifest.gladys_version}"`,
  );
});

test('every scene_actions key has an onSceneAction handler, and vice versa', () => {
  assert.deepEqual(keysOf(manifest.scene_actions).sort(), [...registered.sceneActions].sort());
  assert.deepEqual(Object.values(SCENE_ACTIONS).sort(), keysOf(manifest.scene_actions).sort());
});

test('every widgets key has an onWidgetGet handler, and vice versa', () => {
  assert.deepEqual(keysOf(manifest.widgets), registered.widgets);
  assert.deepEqual(registered.widgets, [WIDGET_KEY]);
});

test('the scene trigger is the one the code fires, with its reasons and variables', () => {
  assert.deepEqual(keysOf(manifest.scene_triggers), Object.values(SCENE_TRIGGERS));
  const [trigger] = manifest.scene_triggers;
  const reasons = trigger.fields.find((field) => field.key === 'reason');
  // Every reason the code can send; field and target errors never fire it.
  assert.deepEqual(
    reasons.options.map((option) => option.value).sort(),
    Object.values(ERROR_KINDS)
      .filter((kind) => !['field', 'target'].includes(kind))
      .sort(),
  );
  assert.deepEqual(keysOf(trigger.variables).sort(), ['error', 'reason', 'target_name']);
});

test('the configuration has a name and a target per slot, the secret key a secret', () => {
  for (const slot of TARGET_SLOTS) {
    const name = manifest.config_schema.find((field) => field.key === nameKey(slot));
    const target = manifest.config_schema.find((field) => field.key === targetKey(slot));
    assert.equal(name?.type, 'string', nameKey(slot));
    assert.equal(target?.type, 'string', targetKey(slot));
  }
  const secret = manifest.config_schema.find((field) => field.key === 'secret_access_key');
  assert.equal(secret.type, 'secret');
  const region = manifest.config_schema.find((field) => field.key === 'region');
  assert.deepEqual(
    region.options.map((option) => option.value),
    REGIONS.map(([code]) => code),
  );
});

test('the widget form opened by its button needs Gladys >= 5.2.0', () => {
  // Buttons opening a form (Gladys#3168) shipped in 5.2.0.
  assert.ok(SEND_ACTION);
  assert.ok(isAtLeast(minGladysVersion(), [5, 2, 0]), manifest.gladys_version);
});

test('the scene actions keep within their limits', () => {
  for (const action of manifest.scene_actions) {
    assert.ok(action.fields.length <= 10, `${action.key}: 10 fields at most`);
    assert.ok(action.timeout_seconds <= 60, `${action.key}: timeout`);
    // Actions apply no default and cannot fill a secret (Gladys#3154, #3155).
    for (const field of action.fields) {
      assert.notEqual(field.type, 'secret', `${action.key}.${field.key}`);
      assert.equal(field.default, undefined, `${action.key}.${field.key}`);
    }
  }
});

test('config_schema defaults stay consistent with DEFAULT_CONFIG', () => {
  for (const field of manifest.config_schema) {
    if (field.default !== undefined) {
      assert.equal(
        DEFAULT_CONFIG[field.key],
        field.default,
        `DEFAULT_CONFIG.${field.key} must match the manifest default`,
      );
    }
  }
});

test('section fields are purely presentational', () => {
  const sections = manifest.config_schema.filter((f) => f.type === 'section');
  assert.ok(sections.length > 0, 'the configuration opens with a section block');
  for (const section of sections) {
    // A section stores NO value: declaring `required`, `default` or
    // `placeholder` on it rejects the manifest, and its key must never leak
    // into the config the code manipulates.
    assert.equal(section.required, undefined, `section "${section.key}" must not be required`);
    assert.equal(section.default, undefined, `section "${section.key}" must not have a default`);
    assert.equal(
      section.placeholder,
      undefined,
      `section "${section.key}" must not have a placeholder`,
    );
    assert.ok(section.label?.en, `section "${section.key}" needs an English label`);
    assert.ok(
      !(section.key in DEFAULT_CONFIG),
      `section "${section.key}" stores no value and must not appear in DEFAULT_CONFIG`,
    );
    for (const link of section.links ?? []) {
      assert.match(link.url, /^https:\/\//, 'section links must be https');
    }
  }
});

test('dynamic selects declare a source and no static options', () => {
  const dynamicSelects = allFields.filter((f) => f.source !== undefined);
  assert.ok(dynamicSelects.length > 0, 'the channels are chosen among the devices');
  for (const field of dynamicSelects) {
    assert.equal(field.source, 'devices', 'the only core-defined source in V1 is "devices"');
    assert.equal(
      field.options,
      undefined,
      `field "${field.key}": declaring source and options together rejects the manifest`,
    );
  }
});

test('the manifest version is the package version, and the image is tagged with it', () => {
  // The Release workflow writes all three: a mismatch means one was edited by
  // hand, and Gladys would offer a version whose image is another one.
  assert.equal(manifest.version, pkg.version, 'manifest version must match package.json');
  assert.ok(
    manifest.docker_image.endsWith(`:${manifest.version}`),
    `docker_image must be tagged :${manifest.version}, got "${manifest.docker_image}"`,
  );
});

test('the catalog description holds 10 to 100 characters per language', () => {
  // A store rule (the catalog card is short): a longer text rejects the
  // manifest.
  assert.ok(manifest.description.en, 'the description needs an English text');
  for (const [lang, text] of Object.entries(manifest.description)) {
    assert.ok(
      text.length >= 10 && text.length <= 100,
      `description.${lang} has ${text.length} characters (10 to 100 allowed)`,
    );
  }
});

test('field placeholders are multi-language objects', () => {
  // Like `label` and `description`: a plain string rejects the manifest.
  const withPlaceholder = allFields.filter((f) => f.placeholder !== undefined);
  assert.ok(withPlaceholder.length > 0, 'some fields have a placeholder');
  for (const field of withPlaceholder) {
    assert.equal(typeof field.placeholder, 'object', `field "${field.key}": placeholder`);
    assert.ok(field.placeholder.en, `field "${field.key}": placeholder needs an English text`);
  }
});
