import { z } from 'zod';
import { Timestamp, Uuid } from '../common';

/**
 * Crypto payment rails of the Ghost API: networks, assets and invoices. The API holds public keys
 * only; private keys never leave an offline wallet.
 */

/**
 * Payment networks. EVM chains (Ethereum, BNB Chain, Polygon, Arbitrum One, Base) share one account key
 * (m/44'/60'/0') and one index counter: an EVM address belongs to exactly one invoice on all of them.
 */
export const CryptoNetwork = z.enum([
  'bitcoin',
  'ethereum',
  'bsc',
  'polygon',
  'arbitrum',
  'base',
  'tron',
  'solana',
  /**
   * TON (ADR 0125): ONE merchant address + a unique text comment (`memo`) per
   * invoice — native TON and USDT on TON (jetton) — instead of a derived address.
   */
  'ton',
]);
export type CryptoNetwork = z.infer<typeof CryptoNetwork>;

/**
 * Asset ids = `<symbol>-<network>` (lowercase). The owner-approved list: USDT (TRX, ETH, SOL, POL,
 * BSC, ARB), USDC (ETH, SOL, POL, BSC, ARB, BASE), EURC (ETH, SOL), BTC, ETH (Ethereum, Arbitrum,
 * Base), SOL, BNB, TRX, POL. BSC USDT/USDC are the Binance-Peg BEP-20 tokens with 18 decimals.
 */
export const CryptoAssetId = z.enum([
  'usdt-tron',
  'usdt-ethereum',
  'usdt-solana',
  'usdt-polygon',
  'usdc-ethereum',
  'usdc-solana',
  'usdc-polygon',
  'eurc-ethereum',
  'eurc-solana',
  'btc-bitcoin',
  'eth-ethereum',
  'sol-solana',
  'bnb-bsc',
  'trx-tron',
  'pol-polygon',
  'usdt-bsc',
  'usdc-bsc',
  'usdt-arbitrum',
  'usdc-arbitrum',
  'eth-arbitrum',
  'usdc-base',
  'eth-base',
  'ton-ton',
  'usdt-ton',
]);
export type CryptoAssetId = z.infer<typeof CryptoAssetId>;

export const CryptoAsset = z.object({
  id: CryptoAssetId,
  /** Ticker shown to the customer: USDT, USDC, EURC, BTC, ETH, SOL, BNB, TRX, POL. */
  symbol: z.string(),
  network: CryptoNetwork,
  /** Customer-facing network label, e.g. "TRON (TRC-20)", "Ethereum (ERC-20)", "BNB Chain (BEP-20)", "Arbitrum One", "Base". */
  networkName: z.string(),
  decimals: z.number().int().min(0).max(30),
  /** Token contract / mint address; null for the chain's native coin. */
  contract: z.string().nullable(),
  /** Icon keys for the coin and its network (resolved by the web app's icon set). */
  icon: z.string(),
  networkIcon: z.string(),
  /** Confirmations (blocks) required before the order is paid (6; fast L2 / BSC blocks: more, ADR 0118). */
  confirmationsRequired: z.number().int().positive(),
  /** Admin can switch an asset off (e.g. chain outage); disabled assets are hidden at checkout. */
  enabled: z.boolean(),
  /**
   * Smallest order total (EUR cents, before the crypto markup) this asset accepts; 0 = none. Network
   * fees make small payments on Ethereum L1 uneconomic. Below it the checkout shows the asset
   * disabled with cheaper networks for the same coin (the API answers `below_minimum`).
   */
  minOrderEurCents: z.number().int().nonnegative(),
});
export type CryptoAsset = z.infer<typeof CryptoAsset>;

export const CryptoInvoiceStatus = z.enum([
  /** Address issued, nothing seen on chain yet. */
  'awaiting_payment',
  /** A matching transfer is on chain (or in the mempool) with < required confirmations. */
  'confirming',
  /** >= required confirmations and amount >= expected (within tolerance) → order paid. */
  'paid',
  /** Confirmed but below the expected amount; support resolves (top up the difference or refund). */
  'underpaid',
  /** Quote window passed with nothing received. A late payment still gets detected and flagged. */
  'expired',
  /** Admin resolved it by hand (refunded, credited, written off). */
  'resolved',
]);
export type CryptoInvoiceStatus = z.infer<typeof CryptoInvoiceStatus>;

export const CryptoInvoice = z.object({
  id: Uuid,
  orderId: Uuid,
  asset: CryptoAssetId,
  network: CryptoNetwork,
  /**
   * Deposit address unique to this invoice (derived index; Solana: pre-derived list). TON: the one
   * merchant address shared by every TON invoice — the `memo` is what identifies the payment.
   */
  address: z.string(),
  /**
   * TON only: the text comment the transfer MUST carry (e.g. `RB7K2Q9M4X`); null on networks with
   * a unique address. The wallet link (`paymentUri`, `ton://transfer/…?text=`) pre-fills it.
   */
  memo: z.string().nullable(),
  /** Amount to send, as a decimal string in whole coin units (no float rounding). */
  amount: z.string(),
  /** The fiat total the quote is based on (order total, before the crypto markup). */
  fiatAmountCents: z.number().int().nonnegative(),
  fiatCurrency: z.string().length(3),
  markupPct: z.number(),
  /** Coin price used (fiat per 1 coin) and when it was scraped. */
  rate: z.string(),
  rateAt: Timestamp,
  /** Wallet deep link / QR payload (BIP21, EIP-681, TRON, Solana Pay, `ton://transfer`). */
  paymentUri: z.string(),
  status: CryptoInvoiceStatus,
  expiresAt: Timestamp,
  /** On-chain progress, once something was received. */
  receivedAmount: z.string().nullable(),
  txHash: z.string().nullable(),
  explorerUrl: z.url().nullable(),
  confirmations: z.number().int().nonnegative(),
  confirmationsRequired: z.number().int().positive(),
  paidAt: Timestamp.nullable(),
});
export type CryptoInvoice = z.infer<typeof CryptoInvoice>;
