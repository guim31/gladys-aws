// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys outside the widget (src/widgets.js):
// connection status, feature names and states, the reports of the actions and
// their errors. Four languages, the four of the Gladys interface; German says
// "du", Spanish "usted". test/i18n.test.js checks them.
// -----------------------------------------------------------------------------

import { ERROR_KINDS } from './aws/client.js';

export const LANGUAGE_FALLBACK = 'en';

export const pick = (text, language) => text?.[language] ?? text?.[LANGUAGE_FALLBACK];

/** Applies `render` to each language of a table. */
export const each = (table, render) =>
  Object.fromEntries(Object.entries(table).map(([lang, value]) => [lang, render(value, lang)]));

/**
 * A failed user action: Gladys shows in red what a handler throws, in green
 * what it returns. The message is the multi-language object.
 */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

// One explanation per error kind (src/aws/client.js), plus the configuration
// problems.
export const ERROR_TEXT = {
  [ERROR_KINDS.CREDENTIALS]: {
    en: 'AWS refused the access key: check its ID and its secret',
    fr: "AWS a refusé la clé d'accès : vérifiez son identifiant et son secret",
    de: 'AWS hat den Zugriffsschlüssel abgelehnt: Prüfe seine ID und sein Geheimnis',
    es: 'AWS ha rechazado la clave de acceso: compruebe su ID y su secreto',
  },
  [ERROR_KINDS.CLOCK]: {
    en: 'AWS finds the clock of Gladys wrong: check the date and time of the machine',
    fr: "AWS trouve l'horloge de Gladys fausse : vérifiez la date et l'heure de la machine",
    de: 'AWS hält die Uhr von Gladys für falsch: Prüfe Datum und Uhrzeit des Rechners',
    es: 'AWS considera incorrecto el reloj de Gladys: compruebe la fecha y la hora del equipo',
  },
  [ERROR_KINDS.DENIED]: {
    en: 'the IAM policy of the key does not allow this action on this target',
    fr: "la politique IAM de la clé n'autorise pas cette action sur cette cible",
    de: 'die IAM-Richtlinie des Schlüssels erlaubt diese Aktion auf diesem Ziel nicht',
    es: 'la política IAM de la clave no permite esta acción en este destino',
  },
  [ERROR_KINDS.NOT_FOUND]: {
    en: 'AWS does not know this target: check its ARN or URL and the region',
    fr: 'AWS ne connaît pas cette cible : vérifiez son ARN ou son URL et la région',
    de: 'AWS kennt dieses Ziel nicht: Prüfe seine ARN oder URL und die Region',
    es: 'AWS no conoce este destino: compruebe su ARN o su URL y la región',
  },
  [ERROR_KINDS.THROTTLED]: {
    en: 'AWS asks to slow down, try again later',
    fr: 'AWS demande de ralentir, réessayez plus tard',
    de: 'AWS bittet um weniger Anfragen, versuche es später erneut',
    es: 'AWS pide reducir el ritmo, inténtelo más tarde',
  },
  [ERROR_KINDS.LIMIT]: {
    en: 'the daily limit of the integration is reached',
    fr: "le plafond journalier de l'intégration est atteint",
    de: 'das Tageslimit der Integration ist erreicht',
    es: 'se ha alcanzado el límite diario de la integración',
  },
  [ERROR_KINDS.REJECTED]: {
    en: 'AWS refused the message',
    fr: 'AWS a refusé le message',
    de: 'AWS hat die Nachricht abgelehnt',
    es: 'AWS ha rechazado el mensaje',
  },
  [ERROR_KINDS.FUNCTION]: {
    en: 'the Lambda function failed',
    fr: 'la fonction Lambda a échoué',
    de: 'die Lambda-Funktion ist fehlgeschlagen',
    es: 'la función Lambda ha fallado',
  },
  [ERROR_KINDS.SERVICE]: {
    en: 'AWS has a problem, try again later',
    fr: 'AWS rencontre un problème, réessayez plus tard',
    de: 'AWS hat ein Problem, versuche es später erneut',
    es: 'AWS tiene un problema, inténtelo más tarde',
  },
  [ERROR_KINDS.UNREACHABLE]: {
    en: 'AWS cannot be reached: check the Internet access of Gladys',
    fr: "AWS est injoignable : vérifiez l'accès à Internet de Gladys",
    de: 'AWS ist nicht erreichbar: Prüfe den Internetzugang von Gladys',
    es: 'AWS no está accesible: compruebe el acceso a Internet de Gladys',
  },
  no_key: {
    en: 'No AWS access key: enter its ID and its secret in the configuration',
    fr: "Aucune clé d'accès AWS : saisissez son identifiant et son secret dans la configuration",
    de: 'Kein AWS-Zugriffsschlüssel: Gib seine ID und sein Geheimnis in der Konfiguration ein',
    es: 'Ninguna clave de acceso de AWS: introduzca su ID y su secreto en la configuración',
  },
  bad_key: {
    en: 'The access key ID starts with AKIA, and the secret has no space: paste them again',
    fr: "L'identifiant de clé commence par AKIA, et le secret n'a pas d'espace : recollez-les",
    de: 'Die Schlüssel-ID beginnt mit AKIA und das Geheimnis hat kein Leerzeichen: Füge sie erneut ein',
    es: 'El ID de clave empieza por AKIA y el secreto no tiene espacios: péguelos de nuevo',
  },
  no_target: {
    en: 'No AWS target: enter an SNS topic, an SQS queue or a Lambda function in the configuration',
    fr: 'Aucune cible AWS : saisissez un sujet SNS, une file SQS ou une fonction Lambda dans la configuration',
    de: 'Kein AWS-Ziel: Gib in der Konfiguration ein SNS-Thema, eine SQS-Warteschlange oder eine Lambda-Funktion ein',
    es: 'Ningún destino AWS: introduzca un tema SNS, una cola SQS o una función Lambda en la configuración',
  },
  bad_target: {
    en: 'Not an SNS topic ARN, SQS queue URL or Lambda function:',
    fr: 'Ni ARN de sujet SNS, ni URL de file SQS, ni fonction Lambda :',
    de: 'Weder ARN eines SNS-Themas noch URL einer SQS-Warteschlange noch Lambda-Funktion:',
    es: 'Ni ARN de tema SNS, ni URL de cola SQS, ni función Lambda:',
  },
  unknown_target: {
    en: 'This target is no longer in the configuration of the integration',
    fr: "Cette cible n'est plus dans la configuration de l'intégration",
    de: 'Dieses Ziel ist nicht mehr in der Konfiguration der Integration',
    es: 'Este destino ya no está en la configuración de la integración',
  },
};

// The action used a target of another kind.
export const TARGET_TEXT = {
  sns: {
    en: 'This target is not an SNS topic',
    fr: "Cette cible n'est pas un sujet SNS",
    de: 'Dieses Ziel ist kein SNS-Thema',
    es: 'Este destino no es un tema SNS',
  },
  sqs: {
    en: 'This target is not an SQS queue',
    fr: "Cette cible n'est pas une file SQS",
    de: 'Dieses Ziel ist keine SQS-Warteschlange',
    es: 'Este destino no es una cola SQS',
  },
  lambda: {
    en: 'This target is not a Lambda function',
    fr: "Cette cible n'est pas une fonction Lambda",
    de: 'Dieses Ziel ist keine Lambda-Funktion',
    es: 'Este destino no es una función Lambda',
  },
};

// The invalid fields of an action.
export const FIELD_TEXT = {
  target: {
    en: 'Choose an AWS target',
    fr: 'Choisissez une cible AWS',
    de: 'Wähle ein AWS-Ziel',
    es: 'Elija un destino AWS',
  },
  message: {
    en: 'Write a message to send',
    fr: 'Écrivez un message à envoyer',
    de: 'Schreibe eine Nachricht zum Senden',
    es: 'Escriba un mensaje para enviar',
  },
  attributes: {
    en: 'Attributes: a JSON object of at most 10 texts or numbers, like {"room": "kitchen"}',
    fr: 'Attributs : un objet JSON de 10 textes ou nombres au plus, comme {"room": "kitchen"}',
    de: 'Attribute: ein JSON-Objekt mit höchstens 10 Texten oder Zahlen, etwa {"room": "kitchen"}',
    es: 'Atributos: un objeto JSON de 10 textos o números como máximo, como {"room": "kitchen"}',
  },
  group_id: {
    en: 'Message group ID: up to 128 characters, without spaces or accents',
    fr: 'ID de groupe de messages : 128 caractères au plus, sans espace ni accent',
    de: 'Nachrichtengruppen-ID: bis zu 128 Zeichen, ohne Leerzeichen oder Akzente',
    es: 'ID de grupo de mensajes: hasta 128 caracteres, sin espacios ni acentos',
  },
  deduplication_id: {
    en: 'Deduplication ID: up to 128 characters, without spaces or accents',
    fr: 'ID de déduplication : 128 caractères au plus, sans espace ni accent',
    de: 'Deduplizierungs-ID: bis zu 128 Zeichen, ohne Leerzeichen oder Akzente',
    es: 'ID de deduplicación: hasta 128 caracteres, sin espacios ni acentos',
  },
};

// Short outcome of a send, shown on the device and in the widget (≤ 24).
export const SHORT_TEXT = {
  sent: { en: 'Sent', fr: 'Envoyé', de: 'Gesendet', es: 'Enviado' },
  never: { en: 'Never', fr: 'Jamais', de: 'Nie', es: 'Nunca' },
  invalid: {
    en: 'Invalid target',
    fr: 'Cible invalide',
    de: 'Ungültiges Ziel',
    es: 'Destino no válido',
  },
  failed: { en: 'Not sent', fr: 'Non envoyé', de: 'Nicht gesendet', es: 'No enviado' },
  [ERROR_KINDS.CREDENTIALS]: {
    en: 'Key refused',
    fr: 'Clé refusée',
    de: 'Schlüssel abgelehnt',
    es: 'Clave rechazada',
  },
  [ERROR_KINDS.CLOCK]: {
    en: 'Clock off',
    fr: 'Horloge fausse',
    de: 'Uhr falsch',
    es: 'Reloj incorrecto',
  },
  [ERROR_KINDS.DENIED]: {
    en: 'Not allowed',
    fr: 'Non autorisé',
    de: 'Nicht erlaubt',
    es: 'No autorizado',
  },
  [ERROR_KINDS.NOT_FOUND]: {
    en: 'Target unknown',
    fr: 'Cible inconnue',
    de: 'Ziel unbekannt',
    es: 'Destino desconocido',
  },
  [ERROR_KINDS.THROTTLED]: {
    en: 'Slowed down by AWS',
    fr: 'Ralenti par AWS',
    de: 'Von AWS gebremst',
    es: 'Frenado por AWS',
  },
  [ERROR_KINDS.LIMIT]: {
    en: 'Daily limit reached',
    fr: 'Plafond atteint',
    de: 'Tageslimit erreicht',
    es: 'Límite alcanzado',
  },
  [ERROR_KINDS.REJECTED]: {
    en: 'Message refused',
    fr: 'Message refusé',
    de: 'Nachricht abgelehnt',
    es: 'Mensaje rechazado',
  },
  [ERROR_KINDS.FUNCTION]: {
    en: 'Function failed',
    fr: 'Fonction en échec',
    de: 'Funktion fehlgeschlagen',
    es: 'Función fallida',
  },
  [ERROR_KINDS.SERVICE]: {
    en: 'AWS error',
    fr: 'Erreur AWS',
    de: 'AWS-Fehler',
    es: 'Error de AWS',
  },
  [ERROR_KINDS.UNREACHABLE]: {
    en: 'Unreachable',
    fr: 'Injoignable',
    de: 'Nicht erreichbar',
    es: 'Inaccesible',
  },
};

// Names of the features of a target device (≤ 40), chosen by `language`.
export const FEATURE_NAME = {
  sent_24h: {
    en: 'Messages in 24 h',
    fr: 'Messages sur 24 h',
    de: 'Nachrichten in 24 h',
    es: 'Mensajes en 24 h',
  },
  last_result: {
    en: 'Last result',
    fr: 'Dernier résultat',
    de: 'Letztes Ergebnis',
    es: 'Último resultado',
  },
  last_sent: {
    en: 'Last successful sending',
    fr: 'Dernier envoi réussi',
    de: 'Letzter erfolgreicher Versand',
    es: 'Último envío correcto',
  },
};

// Reports of the actions (≤ 200 with the names filled in by short values).
export const REPORT_TEXT = {
  en: {
    published: (name) => `Message published to "${name}".`,
    queued: (name) => `Message sent to the queue "${name}".`,
    invoked: (name) => `Function "${name}" invoked.`,
    answered: (name, answer) => `Function "${name}" answered: ${answer}`,
    failed: (name, reason) => `Not sent to "${name}": ${reason}.`,
    limit: (count, limit) => `${count}/${limit} in 24 h`,
    keyAccepted: (account) => `Access key accepted (account ${account}).`,
    reachable: (names) => `Reachable: ${names}.`,
    unreachable: (name, reason) => `"${name}": ${reason}.`,
  },
  fr: {
    published: (name) => `Message publié sur « ${name} ».`,
    queued: (name) => `Message envoyé dans la file « ${name} ».`,
    invoked: (name) => `Fonction « ${name} » invoquée.`,
    answered: (name, answer) => `La fonction « ${name} » a répondu : ${answer}`,
    failed: (name, reason) => `Non envoyé à « ${name} » : ${reason}.`,
    limit: (count, limit) => `${count}/${limit} sur 24 h`,
    keyAccepted: (account) => `Clé d'accès acceptée (compte ${account}).`,
    reachable: (names) => `Joignables : ${names}.`,
    unreachable: (name, reason) => `« ${name} » : ${reason}.`,
  },
  de: {
    published: (name) => `Nachricht auf „${name}“ veröffentlicht.`,
    queued: (name) => `Nachricht in die Warteschlange „${name}“ gesendet.`,
    invoked: (name) => `Funktion „${name}“ aufgerufen.`,
    answered: (name, answer) => `Die Funktion „${name}“ hat geantwortet: ${answer}`,
    failed: (name, reason) => `Nicht an „${name}“ gesendet: ${reason}.`,
    limit: (count, limit) => `${count}/${limit} in 24 h`,
    keyAccepted: (account) => `Zugriffsschlüssel akzeptiert (Konto ${account}).`,
    reachable: (names) => `Erreichbar: ${names}.`,
    unreachable: (name, reason) => `„${name}“: ${reason}.`,
  },
  es: {
    published: (name) => `Mensaje publicado en «${name}».`,
    queued: (name) => `Mensaje enviado a la cola «${name}».`,
    invoked: (name) => `Función «${name}» invocada.`,
    answered: (name, answer) => `La función «${name}» ha respondido: ${answer}`,
    failed: (name, reason) => `No enviado a «${name}»: ${reason}.`,
    limit: (count, limit) => `${count}/${limit} en 24 h`,
    keyAccepted: (account) => `Clave de acceso aceptada (cuenta ${account}).`,
    reachable: (names) => `Accesibles: ${names}.`,
    unreachable: (name, reason) => `«${name}»: ${reason}.`,
  },
};

const LOCALES = { en: 'en-GB', fr: 'fr-FR', de: 'de-DE', es: 'es-ES' };

/** The explanation of an error, in one language (the detail of AWS appended). */
export function errorText(err, language) {
  if (err?.kind === ERROR_KINDS.FIELD && FIELD_TEXT[err.field]) {
    return pick(FIELD_TEXT[err.field], language);
  }
  if (err?.kind === ERROR_KINDS.TARGET && TARGET_TEXT[err.field]) {
    return pick(TARGET_TEXT[err.field], language);
  }
  const base = pick(ERROR_TEXT[err?.kind] ?? ERROR_TEXT[ERROR_KINDS.SERVICE], language);
  if (err?.kind === ERROR_KINDS.LIMIT && err.count !== undefined) {
    return `${base} (${REPORT_TEXT[language]?.limit(err.count, err.limit) ?? ''})`;
  }
  return err?.detail && [ERROR_KINDS.REJECTED, ERROR_KINDS.FUNCTION].includes(err.kind)
    ? `${base} (${err.detail})`
    : base;
}

/** "10/12/2026 14:05" in the language of the integration and the time zone of Gladys. */
export function formatDate(date, language, timeZone = process.env.TZ || undefined) {
  try {
    return new Intl.DateTimeFormat(LOCALES[language] ?? LOCALES.en, {
      dateStyle: 'short',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/** "14:05" in the language of the integration and the time zone of Gladys. */
export function formatTime(date, language, timeZone = process.env.TZ || undefined) {
  try {
    return new Intl.DateTimeFormat(LOCALES[language] ?? LOCALES.en, {
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

/** A list of names joined in one language: "A, B and C". */
export function nameList(names, language) {
  try {
    return new Intl.ListFormat(LOCALES[language] ?? LOCALES.en, { type: 'conjunction' }).format(
      names,
    );
  } catch {
    return names.join(', ');
  }
}
