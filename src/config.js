// -----------------------------------------------------------------------------
// Integration configuration (the `config_schema` of the manifest), normalized
// so the rest of the code never deals with `undefined` or a key pasted with
// spaces around it.
//
// Five target slots, each a name and what the user pasted (topic ARN, queue
// URL, function name or ARN): the slot number is the identity of the target in
// Gladys (its device external_id), the name only what Gladys shows.
// -----------------------------------------------------------------------------

import { parseTarget } from './aws/targets.js';

export const LANGUAGES = ['en', 'fr', 'de', 'es'];
export const TARGET_SLOTS = [1, 2, 3, 4, 5];

export const REGIONS = [
  ['us-east-1', 'US East (N. Virginia)'],
  ['us-east-2', 'US East (Ohio)'],
  ['us-west-1', 'US West (N. California)'],
  ['us-west-2', 'US West (Oregon)'],
  ['af-south-1', 'Africa (Cape Town)'],
  ['ap-east-1', 'Asia Pacific (Hong Kong)'],
  ['ap-east-2', 'Asia Pacific (Taipei)'],
  ['ap-northeast-1', 'Asia Pacific (Tokyo)'],
  ['ap-northeast-2', 'Asia Pacific (Seoul)'],
  ['ap-northeast-3', 'Asia Pacific (Osaka)'],
  ['ap-south-1', 'Asia Pacific (Mumbai)'],
  ['ap-south-2', 'Asia Pacific (Hyderabad)'],
  ['ap-southeast-1', 'Asia Pacific (Singapore)'],
  ['ap-southeast-2', 'Asia Pacific (Sydney)'],
  ['ap-southeast-3', 'Asia Pacific (Jakarta)'],
  ['ap-southeast-4', 'Asia Pacific (Melbourne)'],
  ['ap-southeast-5', 'Asia Pacific (Malaysia)'],
  ['ap-southeast-6', 'Asia Pacific (New Zealand)'],
  ['ap-southeast-7', 'Asia Pacific (Thailand)'],
  ['ca-central-1', 'Canada (Central)'],
  ['ca-west-1', 'Canada West (Calgary)'],
  ['eu-central-1', 'Europe (Frankfurt)'],
  ['eu-central-2', 'Europe (Zurich)'],
  ['eu-north-1', 'Europe (Stockholm)'],
  ['eu-south-1', 'Europe (Milan)'],
  ['eu-south-2', 'Europe (Spain)'],
  ['eu-west-1', 'Europe (Ireland)'],
  ['eu-west-2', 'Europe (London)'],
  ['eu-west-3', 'Europe (Paris)'],
  ['il-central-1', 'Israel (Tel Aviv)'],
  ['me-central-1', 'Middle East (UAE)'],
  ['me-south-1', 'Middle East (Bahrain)'],
  ['mx-central-1', 'Mexico (Central)'],
  ['sa-east-1', 'South America (São Paulo)'],
  ['us-gov-east-1', 'AWS GovCloud (US-East)'],
  ['us-gov-west-1', 'AWS GovCloud (US-West)'],
];

export const MIN_DAILY_LIMIT = 1;
export const MAX_DAILY_LIMIT = 10000;

export const nameKey = (slot) => `target_${slot}_name`;
export const targetKey = (slot) => `target_${slot}`;

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest (test/manifest.test.js checks it).
export const DEFAULT_CONFIG = {
  region: 'eu-west-3',
  daily_limit: 200,
  language: 'fr',
};

// An IAM user's access key: "AKIA" then capitals or digits (20 characters
// today). Temporary keys ("ASIA") need a session token: not supported.
export const KEY_ID_PATTERN = /^AKIA[A-Z0-9]{12,124}$/;
// A secret access key: letters, digits, "/", "+" and "=" (40 characters today).
export const SECRET_PATTERN = /^[A-Za-z0-9/+=]{16,128}$/;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

function dailyLimit(raw) {
  const value = typeof raw === 'number' ? raw : Number(text(raw));
  if (text(String(raw ?? '')) === '' || !Number.isFinite(value)) {
    return DEFAULT_CONFIG.daily_limit;
  }
  return Math.min(MAX_DAILY_LIMIT, Math.max(MIN_DAILY_LIMIT, Math.floor(value)));
}

/**
 * Merges the user config with the defaults.
 * @param {Record<string, unknown>} [raw] config returned by the SDK
 * @returns {{
 *   language: string, region: string, keyId: string, secretKey: string,
 *   dailyLimit: number,
 *   targets: { slot: number, name: string, raw: string, target: object|null }[]
 * }} the slots with a target only, in slot order; `target` null when unrecognized
 */
export function normalizeConfig(raw = {}) {
  const language = LANGUAGES.includes(raw?.language) ? raw.language : DEFAULT_CONFIG.language;
  const region = REGIONS.some(([code]) => code === text(raw?.region))
    ? text(raw.region)
    : DEFAULT_CONFIG.region;
  const targets = [];
  for (const slot of TARGET_SLOTS) {
    const value = text(raw?.[targetKey(slot)]);
    if (value === '') {
      continue;
    }
    const target = parseTarget(value, region);
    const name = text(raw?.[nameKey(slot)]).slice(0, 100);
    targets.push({
      slot,
      name: name || target?.label || `AWS ${slot}`,
      raw: value,
      target,
    });
  }
  return {
    language,
    region,
    keyId: text(raw?.access_key_id),
    secretKey: text(raw?.secret_access_key),
    dailyLimit: dailyLimit(raw?.daily_limit),
    targets,
  };
}
