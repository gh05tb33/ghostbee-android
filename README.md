# GhostBee for Android

`io.ghostbee.app`: eSIM data plans ("Ghost data") with an account that is a **handle and a
12-word recovery phrase**: no email, no phone number, no name. Paid in crypto. Built for
GrapheneOS; it works on other Android phones too (passkeys need Android 14+).

Download, guides and the privacy page: <https://ghostbee.io>.

> GhostBee is an independent product of T&T 2026 Ltd (trading as GhostBee and Roambee). It is
> **not affiliated with, endorsed by or sponsored by the GrapheneOS project**. GrapheneOS is a
> trademark of its owner.

## What the app does and does not do

- No Google Play Services, no Firebase, no analytics, no crash reporting, no ads, no push.
- Two permissions: `INTERNET`, and `REQUEST_INSTALL_PACKAGES` ("install updates": used only when
  you tap **Update**, and granted by you in Settings › Install unknown apps). No backup, no
  device-to-device transfer, no cleartext traffic, system CAs only.
- Talks to exactly one site: `https://ghostbee.io/api` (the site's Worker forwards
  `/api/v1/ghost/*` to the API without your IP address, user agent or country; its code is in
  [ghostbee-web](https://github.com/roambee-esim/ghostbee-web), `apps/ghost/src/worker/api.ts`)
  and `https://ghostbee.io/download/` (update check and download).
- The recovery phrase is made on the phone (BIP39, 128-bit entropy from `SecureRandom`), shown
  once, never stored, never copied, never sent. Only `SHA-256` proofs derived from it leave the
  phone (`packages/shared/src/ghost.ts`, `src/crypto/`).
- Screens with the phrase or an eSIM activation code use `FLAG_SECURE` (no screenshots, blank
  Recents thumbnail). A copied activation code is flagged sensitive and cleared after 60 s.
- Abuse control is a proof-of-work solved on the phone: no CAPTCHA, no third party.

### Honest privacy notes

GhostBee reduces what is linked to you; it does not make you anonymous.

- **The mobile network** that serves the eSIM still sees your phone's IMEI, the cells it
  connects to and your data traffic, like with any SIM.
- **The eSIM supplier** behind the plan sees the eSIM's data use.
- **Blockchains are public.** Anyone can see a payment to an invoice address; the sending
  address can often be linked to an exchange account. Crypto payments are screened against
  sanctions lists; a match puts the order on hold for a review.
- **We keep** the handle, a peppered hash of the phrase proof, your passkeys' public keys, your
  orders and payments (accounting records are kept for 6 years, without a link to you once the
  account is deleted), and short-lived session data. We don't keep IP addresses, user agents or
  device data.

Details: <https://ghostbee.io/guide/privacy>.

## Build from source

Requirements: Node 22.12+ (CI uses 24), pnpm 12 (`corepack enable`), JDK 17, Android SDK
(platform 36, build-tools). No Google account is needed.

```sh
pnpm install
pnpm verify                                   # deny-list check, typecheck, tests (no device needed)

cd apps/ghost-android
npx expo prebuild --platform android --clean  # generates android/ (never committed)
cd android && ./gradlew assembleRelease       # app/build/outputs/apk/release/app-release.apk
node ../scripts/check-no-gms.mjs app/build/outputs/apk/release/app-release.apk
```

`scripts/check-no-gms.mjs` fails when the APK contains any `com.google.android.gms`,
`com.google.firebase`, Play Core, install-referrer or ML Kit class, asks for any permission other
than `INTERNET` and `REQUEST_INSTALL_PACKAGES`, allows backup or cleartext, is debuggable, is not
the package `io.ghostbee.app`, has a live wallpaper service not protected by `BIND_WALLPAPER`, or
contains the in-app update's test origin. Its own tests run in `pnpm test`
(`test/check-no-gms.test.ts`).

A build you make yourself is signed with your key, so it installs as a separate app signature:
Android will not update the release app with it (and the in-app update only accepts our
certificate, pinned in the app).

Debug build against a local site Worker (`pnpm --filter @ghostbee/ghost preview` in ghostbee-web,
port 8795):

```sh
GHOST_DEV=1 EXPO_PUBLIC_GHOST_API_URL=http://10.0.2.2:8795/api npx expo prebuild --platform android --clean
cd android && ./gradlew installDebug && cd .. && npx expo start
```

`GHOST_DEV=1` is the only way cleartext is allowed, and only to `localhost`, `127.0.0.1` and
`10.0.2.2`. Release builds refuse a non-https API URL at startup.

**Demo mode** (debug builds only, no backend, no network): every screen with fake data and a red
"DEMO — not a real payment" strip; deposit addresses start with `DEMO-`, so no wallet accepts
them.

```sh
EXPO_PUBLIC_GHOST_DEMO=1 npx expo start --clear
```

Release builds ignore the flag: `src/demo` is folded out of the bundle
(`test/demo-release.test.ts`, `test/bundle-graph.test.ts`).

## Verify a release APK

Releases are published on <https://ghostbee.io/guide/download>. The current version's size,
SHA-256 and signing certificate are also in <https://ghostbee.io/download/latest.json>.

1. **File hash**: `sha256sum ghostbee-<version>.apk` (macOS: `shasum -a 256`) must equal
   `sha256` in `latest.json`.
2. **Signing certificate**: `apksigner verify --print-certs ghostbee-<version>.apk` must print
   exactly one signer whose SHA-256 digest is

   ```
   A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53
   ```

   The same value is shown in the app (Settings › About), served in
   <https://ghostbee.io/.well-known/assetlinks.json>, and pinned in
   `apps/ghost-android/src/lib/config.ts` and the in-app updater. AppVerifier and Obtainium can
   check it for you.

Reproducible builds are not set up yet: the APK on ghostbee.io is built from this source by us,
and the certificate above is what you verify. Android also refuses an update signed with a
different key. [AppVerifier](https://github.com/soupslurpr/AppVerifier) checks an installed app
or an APK against the fingerprint.

**Obtainium** does not pin the signing certificate: on the first install it trusts whatever the
source serves, and Android then enforces that every update is signed by the same key. So once,
after the first install, compare the fingerprint Obtainium (app details) or AppVerifier shows with
the one above. If they differ, uninstall and tell us (SECURITY.md).

## Troubleshooting

- **The app closes right after it opens (GrapheneOS, Pixel 8 or newer).** GrapheneOS enables
  hardware memory tagging (MTE) and other exploit protections for apps; a memory bug in a library
  can then stop the app. Update GrapheneOS and GhostBee first and report it to us. Only as a last
  resort: Settings › Apps › GhostBee › Exploit protection compatibility mode (this weakens the
  protections for this app; turn it off again after the fix).
- **"Can't reach GhostBee".** GrapheneOS can take the Network permission away per app: Settings ›
  Apps › GhostBee › Permissions › Network.
- **No option to add the eSIM.** Turn on Settings › Network & internet › eSIM support, then
  restart the phone. eSIMs can only be added in the Owner user (not a secondary user or private
  space). If the eSIM screen asks for the Camera, you can deny it and enter the code manually.

## Repository layout

| Path | What |
|---|---|
| `apps/ghost-android` | The app (Expo, React Native, Hermes): `src/` screens and logic, `modules/` the small Kotlin modules (FLAG_SECURE + clipboard, in-app update, live wallpapers), `plugins/` the manifest and Gradle hardening, `scripts/check-no-gms.mjs`. |
| `packages/shared` | The Ghost API contract (`/v1/ghost/*` routes with their zod schemas, phrase proof, proof-of-work). |
| `packages/api-client` | Typed fetch client for those routes. |
| `packages/i18n` | Locale registry and the app's strings in 10 languages. |
| `packages/icons`, `packages/catalog` | UI icons and coin marks; the destination type and price formatting. |
| `scripts/denylist.mjs` | Fails CI on secrets, internal identifiers and personal data. |

This repository is published from our private monorepo; the packages are trimmed copies that
contain only what the app uses. Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). Security:
[SECURITY.md](SECURITY.md).

## Licence

GPL-3.0-only, see [LICENSE](LICENSE). Copyright © 2026 T&T 2026 Ltd (company no. 17490180,
England and Wales), trading as GhostBee and Roambee.

Bundled third-party material keeps its own licence: fonts (Tektur, JetBrains Mono, Inter: SIL
OFL 1.1, next to the files in `apps/ghost-android/assets/fonts`), Tabler Icons (MIT), Simple
Icons (CC0) and web3icons (MIT) in `packages/icons` (see its NOTICE.md). Brand and coin marks are
trademarks of their owners and are shown only to identify them. BIP39 English wordlist from
github.com/bitcoin/bips (`apps/ghost-android/assets/bip39/english.txt`, SHA-256
`2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`).
