# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

The integration stores the AWS access key in the Gladys configuration (the
secret key in a secret field), never in `/data`, in the logs or in the states
published to Gladys: the secret only enters the HMAC of the request signature.
`/data` only holds `aws-state.json`: the outcome of the last message of each
target (result, short AWS explanation, dates) and the times of the messages of
the last 24 hours, for the daily limit. Network: HTTPS to the AWS endpoints of
the region (`sts`, `sns`, `sqs`, `lambda` `.<region>.amazonaws.com`), and to
nothing else. The scene actions only reach the targets of the configuration;
use an IAM user restricted to them (policy in the documentation).

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
and the third-party services and devices the integration talks to.
