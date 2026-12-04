# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-04

### Added

- Messages from Gladys scenes to Amazon Web Services: a region, the access key
  of an IAM user, and up to five targets (SNS topic, SQS queue, Lambda
  function).
- One device per target: messages over the last 24 hours, last result, date of
  the last successful sending.
- Scene actions "Publish to an AWS SNS topic" (message, subject, attributes,
  FIFO group), "Send to an AWS SQS queue" (body, attributes, FIFO group and
  deduplication) and "Invoke an AWS Lambda function" (JSON payload,
  asynchronous or waiting for the answer), towards the configured targets only.
- Scene trigger "AWS message not sent", filtered by target and reason.
- A daily limit of messages over a sliding 24 hours, kept across restarts; a
  message is never sent twice.
- Dashboard widget: the messages over 24 hours against the limit, the last
  result of each target and a "Send a message" form.
- "Check the configuration" action: the access key and every target,
  read-only.
- Texts in English, French, German and Spanish.

[Unreleased]: https://github.com/guim31/gladys-aws/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-aws/releases/tag/v1.0.0
