// -----------------------------------------------------------------------------
// A target of the configuration, recognized from what the user pasted:
//
//   SNS topic        arn:aws:sns:eu-west-3:123456789012:alerts(.fifo)
//   SQS queue        https://sqs.eu-west-3.amazonaws.com/123456789012/events(.fifo)
//                    or its ARN arn:aws:sqs:eu-west-3:123456789012:events
//   Lambda function  arn:aws:lambda:eu-west-3:123456789012:function:notify(:alias)
//                    or a name in the region of the configuration: notify, notify:prod
//
// The region of a target is the one of its ARN or URL, the region of the
// configuration otherwise. Nothing else is accepted: the scene actions can
// only reach the targets the user wrote here.
// -----------------------------------------------------------------------------

export const TARGET_KINDS = { SNS: 'sns', SQS: 'sqs', LAMBDA: 'lambda' };

export const REGION_PATTERN = /^[a-z]{2}(-gov|-iso[a-z]?)?-[a-z]+-\d{1,2}$/;
const PARTITION = 'aws(?:-cn|-us-gov)?';
const REGION = '([a-z]{2}(?:-gov)?-[a-z]+-\\d{1,2})';
const ACCOUNT = '(\\d{12})';

const SNS_ARN = new RegExp(
  `^arn:${PARTITION}:sns:${REGION}:${ACCOUNT}:([A-Za-z0-9_-]{1,256}(\\.fifo)?)$`,
);
const SQS_ARN = new RegExp(
  `^arn:${PARTITION}:sqs:${REGION}:${ACCOUNT}:([A-Za-z0-9_-]{1,80}(\\.fifo)?)$`,
);
const LAMBDA_ARN = new RegExp(
  `^arn:${PARTITION}:lambda:${REGION}:${ACCOUNT}:function:([A-Za-z0-9_-]{1,64})(:[A-Za-z0-9$_-]{1,128})?$`,
);
const LAMBDA_NAME = /^(?:(\d{12}):function:)?([A-Za-z0-9_-]{1,64})(:[A-Za-z0-9$_-]{1,128})?$/;
const QUEUE_PATH = /^\/(\d{12})\/([A-Za-z0-9_-]{1,80}(\.fifo)?)$/;

/** The domain of the AWS endpoints of a region (China has its own). */
export const domainOf = (region) =>
  region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com';

function regionOfQueueHost(host) {
  // An interface VPC endpoint: vpce-….sqs.<region>.vpce.amazonaws.com
  const vpce = /\.sqs\.([a-z0-9-]+)\.vpce\.amazonaws\.com(\.cn)?$/.exec(host);
  if (vpce) {
    return vpce[1];
  }
  const modern = /^sqs\.([a-z0-9-]+)\.amazonaws\.com(\.cn)?$/.exec(host);
  if (modern) {
    return modern[1];
  }
  const legacy = /^([a-z0-9-]+)\.queue\.amazonaws\.com(\.cn)?$/.exec(host);
  if (legacy) {
    return legacy[1];
  }
  return host === 'queue.amazonaws.com' ? 'us-east-1' : null;
}

/**
 * @param {string} raw what the user pasted
 * @param {string} defaultRegion the region of the configuration
 * @returns {{ kind: string, region: string, resource: string, label: string, fifo: boolean } | null}
 *   `resource`: the topic ARN, the queue URL or the function name (or ARN)
 */
export function parseTarget(raw, defaultRegion) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) {
    return null;
  }
  let match = SNS_ARN.exec(value);
  if (match) {
    return {
      kind: TARGET_KINDS.SNS,
      region: match[1],
      resource: value,
      label: match[3],
      fifo: Boolean(match[4]),
    };
  }
  match = SQS_ARN.exec(value);
  if (match) {
    const [, region, account, name, fifo] = match;
    return {
      kind: TARGET_KINDS.SQS,
      region,
      resource: `https://sqs.${region}.${domainOf(region)}/${account}/${name}`,
      label: name,
      fifo: Boolean(fifo),
    };
  }
  if (/^https?:\/\//i.test(value)) {
    let url;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    match = QUEUE_PATH.exec(url.pathname);
    if (!match || url.search || url.hash || url.username || url.password) {
      return null;
    }
    return {
      kind: TARGET_KINDS.SQS,
      region: regionOfQueueHost(url.hostname) ?? defaultRegion,
      resource: `${url.origin}${url.pathname}`,
      label: match[2],
      fifo: Boolean(match[3]),
    };
  }
  match = LAMBDA_ARN.exec(value);
  if (match) {
    return {
      kind: TARGET_KINDS.LAMBDA,
      region: match[1],
      resource: value,
      label: match[3],
      fifo: false,
    };
  }
  match = LAMBDA_NAME.exec(value);
  if (match) {
    return {
      kind: TARGET_KINDS.LAMBDA,
      region: defaultRegion,
      resource: value,
      label: match[2],
      fifo: false,
    };
  }
  return null;
}
