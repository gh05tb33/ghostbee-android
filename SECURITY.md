# Security policy

## Reporting a vulnerability

Email **security@roambee.io** (T&T 2026 Ltd, trading as GhostBee and Roambee). Please don't open
a public issue for a vulnerability.

Please include the version (app: Settings › About; site: the page URL), your OS / browser and
version, steps to reproduce and the impact you expect. Don't send anyone's recovery phrase,
activation code or session token: we never ask for them.

- We confirm receipt within 3 working days and aim to fix a confirmed issue within 30 days,
  sooner for anything that exposes a phrase, a token, a payment or what is written to a phone.
- Please give us 90 days (or until a fix is released, if sooner) before public disclosure. We
  credit reporters in the release notes unless you prefer not to be named.
- Test only with your own account and your own devices. No load tests against ghostbee.io, no
  access to other people's data, no payments with funds you don't own.

## Scope

This repository, and the public Ghost API it talks to (`https://ghostbee.io/api/v1/ghost/*`).
The server side is not part of this repository; reports about it are welcome at the same address.
Problems with GrapheneOS itself belong to the GrapheneOS project: GhostBee is not affiliated with it.
