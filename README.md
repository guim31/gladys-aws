# AWS (SNS, SQS, Lambda) for Gladys Assistant

An external integration for [Gladys Assistant](https://gladysassistant.com) that sends messages from your scenes to Amazon Web Services: publish to an **SNS** topic, send to an **SQS** queue (FIFO included), invoke a **Lambda** function. The scope of the Home Assistant `aws` notify platform, with a daily limit and only towards the targets you configure.

> **Developed without the hardware: feedback welcome.** It was written from the AWS documentation and tested against [moto](https://github.com/getmoto/moto), a server imitating AWS with signature and IAM policy checks turned on, not against a real AWS account. Please report how it works for you in the [issues](https://github.com/guim31/gladys-aws/issues).

User documentation, with the minimal IAM policy: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## Features

- A region, the access key of an IAM user, up to **five targets** (SNS topic ARN, SQS queue URL or ARN, Lambda function name or ARN), each a device in Gladys: messages over 24 hours, last result, last successful sending.
- Scene actions **Publish to an AWS SNS topic** (message, subject, attributes, FIFO group), **Send to an AWS SQS queue** (body, attributes, FIFO group and deduplication), **Invoke an AWS Lambda function** (JSON payload, asynchronous or waiting for the answer). A scene can only reach a configured target.
- Scene trigger **AWS message not sent** (filter by target and reason), at most once per target and reason every 15 minutes.
- A **daily limit** of messages over a sliding 24 hours (200 by default), kept in `/data`; a message is never sent twice.
- Dashboard widget: the count against the limit, the last result of each target, and a **Send a message** form.
- **Check the configuration** action: the key (STS) and every target, read-only.
- Texts in English, French, German and Spanish.

## Requirements

- Gladys Assistant 5.2.0 or later, with Internet access.
- An AWS account, an IAM user with the policy of the documentation and an access key. AWS bills every message.

## Installation

In Gladys: **Integrations → Install from GitHub**, then enter `https://github.com/guim31/gladys-aws`. Fill the region, the access key and the targets, save, add the targets from **Discovery**, and use **Check the configuration**.

## Limits

- Cloud only: without Internet access, nothing is sent.
- Long-term IAM user keys only (no session token, role or SSO); AWS China regions are not offered.
- One attempt per message, no automatic retry; a synchronous Lambda answers within 25 seconds.
- It sends only: no subscription to a topic, no reading of a queue.

## Development

```bash
npm ci
npm run format:check && npm run lint && npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

No AWS SDK: the integration signs its requests itself (Signature Version 4, `src/aws/sigv4.js`, checked against the examples of the AWS documentation) and speaks the protocol of each service (query for SNS and STS, AWS JSON 1.0 for SQS, REST JSON for Lambda). The tests run against the fake Gladys of the SDK and an in-memory AWS answering with the replies captured from moto (`test/fixtures/moto-answers.json`). See `CLAUDE.md` for the architecture, the moto test and the pitfalls.

## Credits

- [Amazon Web Services documentation](https://docs.aws.amazon.com/), for Signature Version 4 and the APIs of SNS, SQS, Lambda and STS.
- [moto](https://github.com/getmoto/moto) (Apache 2.0), the AWS imitation the integration was tested against.
- The [Home Assistant AWS integration](https://www.home-assistant.io/integrations/aws/) (Apache 2.0), for the scope.
- [gladys-amazon-ses](https://github.com/LM1LC3N7/gladys-amazon-ses), for the daily limit and the IAM key on the same AWS account.
- Cover: the official AWS logo, from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Amazon_Web_Services_Logo.svg).
- Built from the [Gladys integration template](https://github.com/GladysAssistant/integration-template-js) and SDK.

Not affiliated with Amazon Web Services. AWS, Amazon SNS, Amazon SQS and AWS Lambda are trademarks of Amazon.com, Inc. or its affiliates.

## License

[Apache-2.0](LICENSE)
