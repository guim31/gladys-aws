// -----------------------------------------------------------------------------
// One Gladys device per valid target of the configuration (a slot): the number
// of messages sent to it over the last 24 hours, the outcome of its last
// message, and the date of its last successful sending. The device is also what
// makes the target choosable in the scene actions and the trigger
// (`source: "devices"`, the only dynamic list Gladys offers).
//
// The platform id is the slot number: the ARN or URL may be corrected, the
// name is a label the user may change.
// -----------------------------------------------------------------------------

import { MAX_DAILY_LIMIT } from './config.js';
import { FEATURE_NAME, SHORT_TEXT, errorText, formatDate, pick } from './texts.js';

export const DEVICE_TYPE = 'target';
export const FEATURES = {
  SENT: 'sent_24h',
  RESULT: 'last_result',
  LAST_SENT: 'last_sent',
};
export const PARAM_SLOT = 'SLOT';
export const PARAM_KIND = 'KIND';
const MAX_TEXT = 200;

const textFeature = (ids, key, language) => ({
  name: pick(FEATURE_NAME[key], language),
  external_id: ids.feature(key),
  category: 'text',
  type: 'text',
  read_only: true,
  has_feedback: false,
  min: 0,
  max: 0,
});

/**
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {{ slot: number, name: string, target: { kind: string } }} entry
 * @param {string} language language of the feature names
 */
export function buildDevice(gladys, entry, language) {
  const ids = gladys.externalIds(DEVICE_TYPE, String(entry.slot));
  return {
    name: entry.name.slice(0, 255),
    external_id: ids.device,
    should_poll: false,
    params: [
      { name: PARAM_SLOT, value: String(entry.slot) },
      { name: PARAM_KIND, value: entry.target.kind },
    ],
    features: [
      {
        name: pick(FEATURE_NAME.sent_24h, language),
        external_id: ids.feature(FEATURES.SENT),
        category: 'counter-sensor',
        type: 'integer',
        read_only: true,
        has_feedback: false,
        min: 0,
        max: MAX_DAILY_LIMIT,
      },
      textFeature(ids, FEATURES.RESULT, language),
      textFeature(ids, FEATURES.LAST_SENT, language),
    ],
  };
}

/** The slot behind a device external_id, or null. */
export function slotOf(gladys, externalId) {
  if (typeof externalId !== 'string') {
    return null;
  }
  const prefix = gladys.externalIds(DEVICE_TYPE, '').device;
  if (!externalId.startsWith(prefix)) {
    return null;
  }
  const slot = Number(externalId.slice(prefix.length).split(':')[0]);
  return Number.isInteger(slot) && slot > 0 ? slot : null;
}

export const deviceIdOf = (gladys, slot) => gladys.externalIds(DEVICE_TYPE, String(slot)).device;

export const shorten = (text, max = MAX_TEXT) => {
  const characters = Array.from(text);
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : text;
};

/** The short outcome of the last message: "Sent", "Not allowed"… */
export function resultText(record, language) {
  if (!record?.result) {
    return pick(SHORT_TEXT.never, language);
  }
  if (record.result.ok) {
    return pick(SHORT_TEXT.sent, language);
  }
  return pick(SHORT_TEXT[record.result.kind] ?? SHORT_TEXT.failed, language);
}

/**
 * The states of a target device.
 * @param {{ result?: { ok: boolean, kind?: string, detail?: string }, sentAt?: string }} record
 * @param {number} sent messages sent to the target over the last 24 hours
 */
export function targetStates(gladys, slot, record, sent, language) {
  const ids = gladys.externalIds(DEVICE_TYPE, String(slot));
  let result = resultText(record, language);
  if (record?.result && !record.result.ok) {
    const separator = language === 'fr' ? ' : ' : ': ';
    result = `${pick(SHORT_TEXT.failed, language)}${separator}${errorText(record.result, language)}`;
  }
  const sentAt = record?.sentAt ? new Date(record.sentAt) : null;
  return [
    { device_feature_external_id: ids.feature(FEATURES.SENT), state: sent },
    { device_feature_external_id: ids.feature(FEATURES.RESULT), text: shorten(result) },
    {
      device_feature_external_id: ids.feature(FEATURES.LAST_SENT),
      text:
        sentAt && !Number.isNaN(sentAt.getTime())
          ? formatDate(sentAt, language)
          : pick(SHORT_TEXT.never, language),
    },
  ];
}
