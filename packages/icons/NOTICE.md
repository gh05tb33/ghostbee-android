# Third-party icon sources

Every path in this package is vendored (copied as data); nothing is loaded at runtime or from
the network.

| File | Source | Licence | Use |
|---|---|---|---|
| `src/brands.gen.ts` | [Simple Icons](https://simpleicons.org) (`simple-icons`, `scripts/vendor-simple-icons.mjs`) | CC0-1.0 | OS, sign-in, social and coin logos |
| `src/web3.gen.ts` | [web3icons](https://web3icons.io) (`@web3icons/core`, mono variants, `scripts/vendor-web3icons.mjs`) | MIT, © 0xa3k5 | USDC, TRX and TRON network marks (missing in Simple Icons) |
| `src/tabler.gen.ts` | [Tabler Icons](https://tabler.io/icons) (`@tabler/icons`, outline, `scripts/vendor-tabler.mjs`) | MIT, © 2020-2026 Paweł Kuna | GhostBee app + ghostbee.io UI icons; `TABLER_LICENSE` holds the full notice |
| `src/glyphs.ts` | [Lucide](https://lucide.dev) | ISC | Neutral line glyphs (devices, payments, chat) |

Brand and coin marks are trademarks of their owners. Show them only to identify the brand, coin
or network: unaltered, monochrome (or the official colour where `brandColour` allows it), never
stretched or recombined into a new logo.
