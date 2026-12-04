// -----------------------------------------------------------------------------
// Dashboard widget "AWS" (manifest `widgets`, key `aws`): the messages sent over
// the last 24 hours against the daily limit, one line per target with the
// outcome of its last message, and a "Send a message" button opening a short
// form (Gladys 5.2+).
//
// Budget of the core: 8 components, 2 texts. Here: 1 status (or 1 caption)
// and 1 button.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { deviceIdOf, resultText, shorten } from './devices.js';
import { formatTime, pick } from './texts.js';

export const WIDGET_KEY = 'aws';
export const SEND_ACTION = 'send_message';

// Short texts of the widget: buttons (≤ 24), form labels and status values
// (≤ 40), caption (≤ 80).
export const TEXT = {
  send: {
    en: 'Send a message',
    fr: 'Envoyer un message',
    de: 'Nachricht senden',
    es: 'Enviar un mensaje',
  },
  target: { en: 'Target', fr: 'Cible', de: 'Ziel', es: 'Destino' },
  message: { en: 'Message', fr: 'Message', de: 'Nachricht', es: 'Mensaje' },
  count: {
    en: 'Messages in 24 h',
    fr: 'Messages sur 24 h',
    de: 'Nachrichten in 24 h',
    es: 'Mensajes en 24 h',
  },
  empty: {
    en: 'Enter an AWS access key and a target in the configuration.',
    fr: "Saisissez une clé d'accès AWS et une cible dans la configuration.",
    de: 'Gib in der Konfiguration einen AWS-Zugriffsschlüssel und ein Ziel ein.',
    es: 'Introduzca una clave de acceso de AWS y un destino en la configuración.',
  },
};

/** The name of a target: the one given in Gladys when its device is added. */
export function targetName(gladys, entry) {
  const id = deviceIdOf(gladys, entry.slot);
  const device = (gladys.devices ?? []).find((item) => item.external_id === id);
  return device?.name || entry.name;
}

function targetRow(gladys, entry, record, language) {
  const value = resultText(record, language);
  const at = record?.result?.at ? new Date(record.result.at) : null;
  const when = at && !Number.isNaN(at.getTime()) ? ` ${formatTime(at, language)}` : '';
  let color = WIDGET_COLORS.NEUTRAL;
  let icon;
  if (record?.result?.ok) {
    color = WIDGET_COLORS.SUCCESS;
    icon = 'check-circle';
  } else if (record?.result) {
    color = WIDGET_COLORS.DANGER;
    icon = 'alert-triangle';
  }
  return {
    label: shorten(targetName(gladys, entry), 40),
    value: shorten(`${value}${when}`, 40),
    color,
    ...(icon ? { icon } : {}),
  };
}

function countRow(count, limit, language) {
  let color = WIDGET_COLORS.NEUTRAL;
  if (count >= limit) {
    color = WIDGET_COLORS.DANGER;
  } else if (count >= limit * 0.8) {
    color = WIDGET_COLORS.WARNING;
  }
  return { label: pick(TEXT.count, language), value: `${count}/${limit}`, color, icon: 'send' };
}

/**
 * The content of the widget.
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} state
 * @param {{ slot: number, name: string }[]} state.targets the valid targets
 * @param {Record<string, object>} state.records the stored outcome per slot
 * @param {number} state.count messages sent over the last 24 hours
 * @param {number} state.limit the daily limit
 * @param {string} language
 * @param {{ show_count?: boolean, show_send_button?: boolean }} [settings]
 */
export function buildWidgetContent(gladys, { targets, records, count, limit }, language, settings) {
  if (targets.length === 0) {
    return {
      ttl_seconds: 300,
      components: [{ type: 'text', variant: 'caption', text: pick(TEXT.empty, language) }],
    };
  }
  const items = targets.map((entry) =>
    targetRow(gladys, entry, records[String(entry.slot)], language),
  );
  if (settings?.show_count !== false) {
    items.unshift(countRow(count, limit, language));
  }
  const components = [{ type: 'status', items }];
  if (settings?.show_send_button !== false) {
    const same = (name) => ({ en: name, fr: name, de: name, es: name });
    components.push({
      type: 'button',
      label: pick(TEXT.send, language),
      icon: 'send',
      style: 'secondary',
      action: {
        key: SEND_ACTION,
        fields: [
          {
            key: 'target',
            type: 'select',
            label: TEXT.target,
            required: true,
            default: String(targets[0].slot),
            options: targets.map((entry) => ({
              value: String(entry.slot),
              label: same(shorten(targetName(gladys, entry), 40)),
            })),
          },
          { key: 'message', type: 'string', label: TEXT.message, required: true },
        ],
      },
    });
  }
  return { ttl_seconds: 300, components };
}
