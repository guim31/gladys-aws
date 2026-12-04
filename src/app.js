// -----------------------------------------------------------------------------
// The integration: wires the Gladys SDK to Amazon SNS, SQS and Lambda.
//
// - Configuration: a region, the access key of an IAM user, up to five targets
//   (SNS topic, SQS queue, Lambda function), a daily limit of messages.
// - Discovery: one device per target (src/devices.js): messages over the last
//   24 hours, outcome of the last message, last successful sending.
// - Scene actions: publish to an SNS topic, send to an SQS queue, invoke a
//   Lambda function, to a configured target only (never a free ARN).
// - Scene trigger `delivery_failed`: a message could not be sent.
// - Action `check_configuration`: the key (STS) and every target, read-only.
// - Widget `aws`: the count against the limit, the targets, a send form.
//
// The daily limit counts a message before it leaves, over a sliding 24 hours
// kept in /data; a refusal of AWS (4xx) gives it back, anything that may have
// left (timeout, 5xx) keeps it. A message is never sent again automatically.
// -----------------------------------------------------------------------------

import { createHash, randomUUID } from 'node:crypto';
import { createLogger } from '@gladysassistant/integration-sdk';
import { AwsError, ERROR_KINDS, cleanDetail, createAwsClient } from './aws/client.js';
import { httpRequest } from './aws/http.js';
import { TARGET_KINDS } from './aws/targets.js';
import { KEY_ID_PATTERN, SECRET_PATTERN, normalizeConfig } from './config.js';
import { buildDevice, deviceIdOf, shorten, slotOf, targetStates } from './devices.js';
import { createFailureLog } from './log.js';
import { Store } from './store.js';
import { ActionFailure, ERROR_TEXT, REPORT_TEXT, each, errorText, nameList } from './texts.js';
import { SEND_ACTION, WIDGET_KEY, buildWidgetContent, targetName } from './widgets.js';

export { ActionFailure };

const logger = createLogger({ name: 'aws' });

export const ACTION_KEY = 'check_configuration';
export const SCENE_ACTIONS = {
  SNS: 'sns_publish',
  SQS: 'sqs_send',
  LAMBDA: 'lambda_invoke',
};
export const SCENE_TRIGGERS = { FAILED: 'delivery_failed' };
export const DAY_MS = 24 * 60 * 60 * 1000;
// The counts go down as messages leave the 24-hour window: recomputed this often.
export const TICK_MS = 10 * 60 * 1000;
export const HEARTBEAT_MS = 12 * 60 * 60 * 1000;
// A trigger fires at most once per target and reason in this window.
export const TRIGGER_WINDOW_MS = 15 * 60 * 1000;
export const INVOCATION_TYPES = { EVENT: 'event', SYNC: 'request_response' };
// Kinds that say the key itself is wrong: the status of the integration turns red.
const KEY_KINDS = new Set([ERROR_KINDS.CREDENTIALS, ERROR_KINDS.CLOCK]);
const ID_PATTERN = /^[\x21-\x7e]{1,128}$/;
const ATTRIBUTE_NAME = /^(?!aws\.|amazon\.)[A-Za-z0-9_-][A-Za-z0-9_.-]{0,255}$/i;
// SNS reserves AWS.SNS.* (SMS type, sender ID…) and AWS.MM.* for its own settings.
const SNS_RESERVED = /^AWS\.(SNS|MM)\.[A-Za-z0-9_.-]{1,250}$/;
// A lone surrogate (a variable cut in the middle of an emoji) cannot be encoded.
const wellFormed = (value) => (typeof value === 'string' ? value.toWellFormed() : value);

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// A short fingerprint: tells a changed value apart without storing it.
const fingerprint = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12);

const fieldError = (field) =>
  new AwsError(ERROR_KINDS.FIELD, `The field ${field} is invalid`, { field });

/** Message attributes from a JSON object of texts and numbers (10 at most). */
export function parseAttributes(raw, { sns = false } = {}) {
  const value = text(raw);
  if (value === '') {
    return {};
  }
  let data;
  try {
    data = JSON.parse(value);
  } catch {
    throw fieldError('attributes');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw fieldError('attributes');
  }
  const entries = Object.entries(data);
  if (entries.length > 10) {
    throw fieldError('attributes');
  }
  const attributes = {};
  for (const [name, item] of entries) {
    const allowed = ATTRIBUTE_NAME.test(name) || (sns && SNS_RESERVED.test(name));
    if (!allowed || name.includes('..') || name.endsWith('.')) {
      throw fieldError('attributes');
    }
    if (typeof item === 'number' && Number.isFinite(item)) {
      attributes[name] = item;
    } else if (typeof item === 'boolean' || (typeof item === 'string' && item !== '')) {
      attributes[name] = wellFormed(String(item));
    } else {
      throw fieldError('attributes');
    }
  }
  return attributes;
}

/** An SNS subject: printable ASCII, one line, 100 characters (accents dropped). */
export function snsSubject(raw) {
  const ascii = text(raw)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // SNS wants "less than 100 characters".
  return ascii.slice(0, 99).trim();
}

/** A Lambda payload: the JSON written, or `{"message": "…"}` around plain text. */
export function lambdaPayload(raw) {
  const value = text(raw);
  if (value === '') {
    return '{}';
  }
  try {
    JSON.parse(value);
    return value;
  } catch {
    return JSON.stringify({ message: value });
  }
}

const optionalId = (raw, field) => {
  const value = text(raw);
  if (value !== '' && !ID_PATTERN.test(value)) {
    throw fieldError(field);
  }
  return value;
};

/**
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} [options] replaced by the tests
 * @param {Function} [options.request] src/aws/http.js or a fake
 * @param {{ load: Function, save: Function }} [options.store]
 * @param {() => Date} [options.now]
 * @param {string} [options.endpoint] one URL for every AWS service (moto)
 */
export function registerHandlers(gladys, options = {}) {
  const {
    request = httpRequest,
    store = new Store(),
    now = () => new Date(),
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    endpoint = process.env.AWS_ENDPOINT_URL || undefined,
  } = options;

  let config = normalizeConfig({});
  let records = {}; // slot → { result: { ok, kind?, detail?, at }, sentAt, target }
  let sends = []; // { t, slot }: messages that left (or may have) over 24 h
  let loaded = null;
  let timer = null;
  let lastForced = 0;
  let lastStatus = null;
  let keyProblem = null; // a KEY_KINDS kind found by AWS for the current key
  let keyPrint = null;
  const lastTrigger = new Map(); // `${slot}:${reason}` → time
  const failureLogs = new Map(); // slot → failure log
  const keyLog = createFailureLog(logger, { recovered: 'AWS accepts the access key again' });
  const limitLog = createFailureLog(logger, { recovered: 'Below the daily limit again' });

  const validTargets = () => config.targets.filter((entry) => entry.target);
  const findTarget = (slot) => validTargets().find((entry) => entry.slot === slot) ?? null;
  const keyFormatOk = () =>
    KEY_ID_PATTERN.test(config.keyId) && SECRET_PATTERN.test(config.secretKey);
  const client = () =>
    createAwsClient({
      credentials: { keyId: config.keyId, secretKey: config.secretKey },
      request,
      now,
      endpoint,
    });

  function failureLog(slot) {
    if (!failureLogs.has(slot)) {
      failureLogs.set(
        slot,
        createFailureLog(logger, { recovered: `Target ${slot}: messages go through again` }),
      );
    }
    return failureLogs.get(slot);
  }

  function prune() {
    const since = now().getTime() - DAY_MS;
    sends = sends.filter((send) => send.t > since);
  }

  // The messages of the target now in a slot, not of the one it replaced.
  const countOf = (entry) =>
    sends.filter(
      (send) =>
        send.slot === entry.slot && (!send.target || send.target === fingerprint(entry.raw)),
    ).length;
  const save = () => store.save({ targets: records, sends });

  // --- Gladys side effects, never fatal --------------------------------------

  function refreshWidget() {
    try {
      gladys.requestWidgetRefresh(WIDGET_KEY);
    } catch (err) {
      logger.debug(`Widget refresh not requested: ${err.message}`);
    }
  }

  function statusMessage() {
    if (!config.keyId || !config.secretKey) {
      return ERROR_TEXT.no_key;
    }
    if (!keyFormatOk()) {
      return ERROR_TEXT.bad_key;
    }
    if (keyProblem) {
      return ERROR_TEXT[keyProblem];
    }
    if (config.targets.length === 0) {
      return ERROR_TEXT.no_target;
    }
    const invalid = config.targets.filter((entry) => !entry.target);
    if (invalid.length > 0) {
      // Named as in the configuration: there is no device for them.
      const names = invalid.map((entry) => entry.name).join(', ');
      return each(ERROR_TEXT.bad_target, (line) => `${line} ${names}`);
    }
    return null;
  }

  async function publishStatus() {
    const message = statusMessage();
    const key = JSON.stringify(message);
    if (key === lastStatus || !gladys.connected) {
      return;
    }
    try {
      await gladys.setConnectionStatus(message === null, message ?? undefined);
      lastStatus = key;
    } catch (err) {
      logger.warn(`Cannot publish the connection status: ${err.message}`);
    }
  }

  const isAdded = (slot) =>
    (gladys.devices ?? []).some((device) => device.external_id === deviceIdOf(gladys, slot));

  /** The states of the targets added in Gladys; `force` re-sends unchanged ones. */
  async function publishStates({ force = false, slots } = {}) {
    prune();
    const states = validTargets()
      .filter((entry) => (slots ? slots.includes(entry.slot) : true))
      .filter((entry) => isAdded(entry.slot))
      .flatMap((entry) =>
        targetStates(
          gladys,
          entry.slot,
          records[String(entry.slot)],
          countOf(entry),
          config.language,
        ),
      );
    if (states.length === 0) {
      return;
    }
    try {
      if (force) {
        for (const state of states) {
          gladys.forgetPublishedStates(state.device_feature_external_id);
        }
      }
      await gladys.publishChangedStates(states);
    } catch (err) {
      logger.warn(`Cannot publish the target states: ${err.message}`);
    }
  }

  // Every 10 minutes: the counts that went down; every 12 hours, everything
  // (Gladys says "no recent value" after 48 h without a state).
  function scheduleTick() {
    if (timer) {
      clearTimer(timer);
    }
    timer = setTimer(() => {
      timer = null;
      const time = now().getTime();
      const force = time - lastForced >= HEARTBEAT_MS;
      if (force) {
        lastForced = time;
      }
      const before = sends.length;
      publishStates({ force })
        .then(() => {
          if (sends.length !== before) {
            save();
            refreshWidget();
          }
          if (sends.length < config.dailyLimit) {
            limitLog.ok();
          }
        })
        .catch((err) => logger.debug(`Tick failed: ${err.message}`))
        .finally(scheduleTick);
    }, TICK_MS);
    timer?.unref?.();
  }

  async function publishDevices() {
    const devices = validTargets().map((entry) => buildDevice(gladys, entry, config.language));
    await gladys.publishDiscoveredDevices(devices);
    logger.debug(`${devices.length} AWS target(s) published in Discovery`);
  }

  /** STS GetCallerIdentity: says at once whether AWS accepts the key. */
  async function checkKey() {
    if (!keyFormatOk()) {
      return;
    }
    try {
      await client().callerIdentity(config.region);
      keyProblem = null;
      keyLog.ok();
    } catch (err) {
      if (KEY_KINDS.has(err.kind)) {
        keyProblem = err.kind;
      }
      keyLog.fail(`Cannot check the access key with AWS STS: ${err.message}`);
    }
  }

  async function applyConfig(raw) {
    config = normalizeConfig(raw);
    if (!loaded) {
      loaded = store.load().then((data) => {
        records = data?.targets && typeof data.targets === 'object' ? data.targets : {};
        sends = Array.isArray(data?.sends)
          ? data.sends.filter((send) => Number.isFinite(send?.t) && Number.isInteger(send?.slot))
          : [];
      });
    }
    await loaded;
    prune();
    // A target changed: the outcome of the previous one says nothing of it.
    let changed = false;
    for (const entry of config.targets) {
      const key = String(entry.slot);
      if (records[key] && records[key].target !== fingerprint(entry.raw)) {
        delete records[key];
        changed = true;
        lastTrigger.forEach((_, item) => {
          if (item.startsWith(`${key}:`)) {
            lastTrigger.delete(item);
          }
        });
        failureLogs.delete(entry.slot);
      }
    }
    if (changed) {
      save();
    }
    const print = fingerprint(`${config.keyId}\n${config.secretKey}\n${config.region}`);
    if (print !== keyPrint) {
      keyPrint = print;
      keyProblem = null;
      await checkKey();
    }
    logger.info(
      `${validTargets().length} AWS target(s) configured in ${config.region}, ` +
        `daily limit ${config.dailyLimit}`,
    );
    for (const entry of config.targets.filter((item) => !item.target)) {
      logger.warn(`Target ${entry.slot}: not an SNS topic ARN, SQS queue URL or Lambda function`);
    }
    await publishStatus();
    try {
      await publishDevices();
    } catch (err) {
      logger.warn(`Cannot publish the targets in Discovery: ${err.message}`);
    }
    lastForced = now().getTime();
    await publishStates({ force: true });
    scheduleTick();
    refreshWidget();
  }

  // --- Sending -------------------------------------------------------------------

  async function fireFailure(entry, err) {
    const reason = err.kind;
    const key = `${entry.slot}:${reason}`;
    const time = now().getTime();
    if (time - (lastTrigger.get(key) ?? -Infinity) < TRIGGER_WINDOW_MS) {
      return;
    }
    lastTrigger.set(key, time);
    try {
      await gladys.publishSceneEvent(SCENE_TRIGGERS.FAILED, {
        target: deviceIdOf(gladys, entry.slot),
        target_name: targetName(gladys, entry),
        reason,
        error: errorText(err, config.language),
      });
    } catch (err2) {
      logger.warn(`Cannot fire the delivery_failed trigger: ${err2.message}`);
    }
  }

  async function record(entry, update) {
    records = {
      ...records,
      [String(entry.slot)]: {
        ...records[String(entry.slot)],
        ...update,
        target: fingerprint(entry.raw),
      },
    };
    save();
    await publishStates({ slots: [entry.slot] });
    await publishStatus();
    refreshWidget();
  }

  async function fail(entry, err, origin) {
    const name = targetName(gladys, entry);
    if (err.kind !== ERROR_KINDS.LIMIT) {
      // The limit has its own line, written once for every target.
      failureLog(entry.slot).fail(`Target ${entry.slot}: not sent (${origin}): ${err.message}`);
    }
    // A key refused in another region (one not enabled for the account) says
    // nothing of the key: the error stays on the target.
    if (KEY_KINDS.has(err.kind) && entry.target.region === config.region) {
      keyProblem = err.kind;
    }
    await record(entry, {
      result: {
        ok: false,
        kind: err.kind,
        detail: err.detail,
        ...(err.count !== undefined ? { count: err.count, limit: err.limit } : {}),
        at: now().toISOString(),
      },
    });
    await fireFailure(entry, err);
    return new ActionFailure(
      each(REPORT_TEXT, (report, lang) => report.failed(name, errorText(err, lang))),
    );
  }

  /**
   * Sends one message: the daily limit, the call, the outcome recorded and
   * reported. Throws an ActionFailure (red in Gladys) when nothing left.
   * @param {{ slot: number, name: string, raw: string, target: object }} entry
   * @param {(aws: ReturnType<typeof createAwsClient>) => Promise<object>} send
   * @param {string} origin
   */
  async function deliver(entry, send, origin) {
    await loaded;
    if (!config.keyId || !config.secretKey || !keyFormatOk()) {
      throw new ActionFailure(statusMessage());
    }
    prune();
    if (sends.length >= config.dailyLimit) {
      limitLog.fail(`Daily limit of ${config.dailyLimit} messages reached: nothing sent`);
      throw await fail(
        entry,
        Object.assign(new AwsError(ERROR_KINDS.LIMIT, 'Daily limit reached'), {
          count: sends.length,
          limit: config.dailyLimit,
        }),
        origin,
      );
    }
    const sent = { t: now().getTime(), slot: entry.slot, target: fingerprint(entry.raw) };
    sends.push(sent);
    save();
    let outcome;
    try {
      outcome = await send(client());
    } catch (caught) {
      // A local failure (encoding…) happens before any request: nothing left.
      const err =
        caught instanceof AwsError
          ? caught
          : new AwsError(ERROR_KINDS.REJECTED, `Not sent: ${caught?.message}`, {
              detail: cleanDetail(caught?.message),
              refused: true,
            });
      // Refused by AWS, or no connection at all: nothing left, the message is
      // not counted. A timeout or a 5xx may hide a message that left: counted.
      if (err.refused) {
        sends = sends.filter((item) => item !== sent);
        save();
      }
      throw await fail(entry, err, origin);
    }
    failureLog(entry.slot).ok();
    if (keyProblem) {
      keyProblem = null;
      keyLog.ok();
    }
    await record(entry, {
      result: { ok: true, at: now().toISOString() },
      sentAt: now().toISOString(),
    });
    logger.debug(`Target ${entry.slot}: message sent (${origin})`);
    return outcome;
  }

  function requireTarget(slot, kind) {
    const entry = slot === null ? null : findTarget(slot);
    if (!entry) {
      throw new ActionFailure(
        validTargets().length === 0 ? ERROR_TEXT.no_target : ERROR_TEXT.unknown_target,
      );
    }
    if (kind && entry.target.kind !== kind) {
      throw failure(new AwsError(ERROR_KINDS.TARGET, 'Wrong kind of target', { field: kind }));
    }
    return entry;
  }

  const failure = (err) => new ActionFailure(each(REPORT_TEXT, (_, lang) => errorText(err, lang)));

  /** Runs `body`, turning a field error into a red message. */
  async function guarded(body) {
    try {
      return await body();
    } catch (err) {
      if (err instanceof AwsError && err.kind === ERROR_KINDS.FIELD) {
        throw failure(err);
      }
      throw err;
    }
  }

  const reported = (entry, render) => {
    const name = targetName(gladys, entry);
    return each(REPORT_TEXT, (report, lang) => render(report, name, lang));
  };

  async function publishSns(entry, fields, origin) {
    const message = typeof fields.message === 'string' ? wellFormed(fields.message) : '';
    if (!message.trim()) {
      throw fieldError('message');
    }
    const attributes = parseAttributes(fields.attributes, { sns: true });
    const groupId = optionalId(fields.group_id, 'group_id');
    const subject = snsSubject(fields.subject);
    await deliver(
      entry,
      (aws) =>
        aws.publish(entry.target, {
          message,
          subject: subject || undefined,
          attributes,
          ...(entry.target.fifo
            ? { groupId: groupId || 'gladys', deduplicationId: randomUUID() }
            : {}),
        }),
      origin,
    );
    return reported(entry, (report, name) => report.published(name));
  }

  async function sendSqs(entry, fields, origin) {
    const body = typeof fields.body === 'string' ? wellFormed(fields.body) : '';
    if (!body.trim()) {
      throw fieldError('message');
    }
    const attributes = parseAttributes(fields.attributes);
    const groupId = optionalId(fields.group_id, 'group_id');
    const deduplicationId = optionalId(fields.deduplication_id, 'deduplication_id');
    await deliver(
      entry,
      (aws) =>
        aws.sendMessage(entry.target, {
          body,
          attributes,
          ...(entry.target.fifo
            ? { groupId: groupId || 'gladys', deduplicationId: deduplicationId || randomUUID() }
            : {}),
        }),
      origin,
    );
    return reported(entry, (report, name) => report.queued(name));
  }

  async function invokeLambda(entry, fields, origin) {
    const sync = fields.invocation_type === INVOCATION_TYPES.SYNC;
    const outcome = await deliver(
      entry,
      (aws) =>
        aws.invoke(entry.target, { payload: lambdaPayload(wellFormed(fields.payload)), sync }),
      origin,
    );
    if (sync) {
      const answer = shorten(
        String(outcome.payload ?? '')
          .replace(/\s+/g, ' ')
          .trim() || '—',
        100,
      );
      return reported(entry, (report, name) => report.answered(name, answer));
    }
    return reported(entry, (report, name) => report.invoked(name));
  }

  // --- Handlers ----------------------------------------------------------------

  gladys.onSceneAction(SCENE_ACTIONS.SNS, (fields = {}) =>
    guarded(async () => {
      const entry = requireTarget(slotOf(gladys, fields?.target), TARGET_KINDS.SNS);
      await publishSns(entry, fields, 'scene');
    }),
  );

  gladys.onSceneAction(SCENE_ACTIONS.SQS, (fields = {}) =>
    guarded(async () => {
      const entry = requireTarget(slotOf(gladys, fields?.target), TARGET_KINDS.SQS);
      await sendSqs(entry, fields, 'scene');
    }),
  );

  gladys.onSceneAction(SCENE_ACTIONS.LAMBDA, (fields = {}) =>
    guarded(async () => {
      const entry = requireTarget(slotOf(gladys, fields?.target), TARGET_KINDS.LAMBDA);
      await invokeLambda(entry, fields, 'scene');
    }),
  );

  // Read-only: the key, then every target. Sends nothing, counts nothing.
  gladys.onAction(ACTION_KEY, async () => {
    await loaded;
    if (!config.keyId || !config.secretKey || !keyFormatOk()) {
      throw new ActionFailure(statusMessage());
    }
    const aws = client();
    let account;
    try {
      ({ account } = await aws.callerIdentity(config.region));
      keyProblem = null;
      keyLog.ok();
    } catch (err) {
      if (KEY_KINDS.has(err.kind)) {
        keyProblem = err.kind;
      }
      await publishStatus();
      throw failure(err);
    }
    await publishStatus();
    if (config.targets.length === 0) {
      throw new ActionFailure(
        each(
          ERROR_TEXT.no_target,
          (line, lang) => `${REPORT_TEXT[lang].keyAccepted(account)} ${line}`,
        ),
      );
    }
    const reachable = [];
    const problems = [];
    for (const entry of config.targets) {
      const name = entry.target ? targetName(gladys, entry) : entry.name;
      if (!entry.target) {
        problems.push({ name, err: null });
        continue;
      }
      try {
        await aws.check(entry.target);
        reachable.push(name);
      } catch (err) {
        problems.push({ name, err });
      }
    }
    logger.info(
      `Configuration checked: ${reachable.length}/${config.targets.length} target(s) reachable`,
    );
    const lines = (lang) => [
      REPORT_TEXT[lang].keyAccepted(account),
      ...problems.map(({ name, err }) =>
        REPORT_TEXT[lang].unreachable(
          name,
          err ? errorText(err, lang) : ERROR_TEXT.bad_target[lang].replace(/\s*:$/, ''),
        ),
      ),
      ...(reachable.length > 0 ? [REPORT_TEXT[lang].reachable(nameList(reachable, lang))] : []),
    ];
    const result = each(REPORT_TEXT, (_, lang) => lines(lang).join(' '));
    if (problems.length > 0) {
      throw new ActionFailure(result);
    }
    return result;
  });

  gladys.onWidgetGet(WIDGET_KEY, async ({ language, settings }) => {
    await loaded;
    prune();
    return buildWidgetContent(
      gladys,
      { targets: validTargets(), records, count: sends.length, limit: config.dailyLimit },
      language,
      settings,
    );
  });

  gladys.onWidgetAction(WIDGET_KEY, async (actionKey, params, { values } = {}) => {
    if (actionKey !== SEND_ACTION) {
      throw new Error(`Unknown widget action "${actionKey}"`);
    }
    // A toast holds 200 characters.
    const fit = (report) =>
      each(report, (line) => (line.length > 200 ? `${line.slice(0, 199)}…` : line));
    const slot = Number(values?.target);
    try {
      return fit(
        await guarded(async () => {
          const entry = requireTarget(Number.isInteger(slot) ? slot : null);
          const message = values?.message;
          let report;
          if (entry.target.kind === TARGET_KINDS.SNS) {
            report = await publishSns(entry, { message }, 'widget');
          } else if (entry.target.kind === TARGET_KINDS.SQS) {
            report = await sendSqs(entry, { body: message }, 'widget');
          } else {
            if (!text(message)) {
              throw fieldError('message');
            }
            report = await invokeLambda(entry, { payload: message }, 'widget');
          }
          logger.info(`Target ${entry.slot}: message sent from the widget`);
          return report;
        }),
      );
    } catch (err) {
      if (err instanceof ActionFailure) {
        throw new ActionFailure(fit(err.message));
      }
      throw err;
    }
  });

  // A target added in Gladys: its states now have a feature to land on.
  gladys.onDeviceCreated(async (device) => {
    const slot = slotOf(gladys, device?.external_id);
    if (slot !== null) {
      await publishStates({ force: true, slots: [slot] });
    }
    refreshWidget();
  });
  gladys.onDeviceUpdated(() => refreshWidget());
  gladys.onDeviceDeleted(() => refreshWidget());

  gladys.onConfigUpdated((raw) => applyConfig(raw));

  gladys.on('connected', () => {
    lastStatus = null; // a new connection: publish the status again
    return applyConfig(gladys.config).catch((err) =>
      logger.error('Cannot apply the configuration', err),
    );
  });

  return {
    get config() {
      return config;
    },
    get records() {
      return records;
    },
    get sends() {
      return sends;
    },
    stop() {
      if (timer) {
        clearTimer(timer);
        timer = null;
      }
    },
  };
}
