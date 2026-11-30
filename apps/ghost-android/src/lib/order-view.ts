/**
 * What the order screen shows for each GhostOrderState (packages/shared/src/ghost.ts): one place,
 * so the screen and the tests agree. Copy keys live under `ghostApp:state.<state>`.
 */
import type { GhostOrder, GhostOrderState } from '@ghostbee/shared/ghost';

export type OrderPanel =
  /** Deposit address, amount, QR, wallet link, countdown. */
  | 'pay'
  /** Payment seen or confirmed; waiting for confirmations / the eSIM. */
  | 'progress'
  /** Activation code, ICCID, usage, install help. */
  | 'esim'
  /** A credit top-up that was paid and credited. */
  | 'credited'
  /** Needs support (underpaid, held, failed): calm copy + support line. */
  | 'problem'
  /** Nothing to do (expired, canceled, refunded). */
  | 'closed';

export type Tone = 'neutral' | 'active' | 'ok' | 'warn';

export interface OrderView {
  panel: OrderPanel;
  tone: Tone;
  /** Keep checking the server automatically (see polling.ts for when it stops). */
  poll: boolean;
  /** Show the invoice details (address, amount…). */
  showInvoice: boolean;
  /** Show the support line with the order number. */
  support: boolean;
  /** i18n keys. */
  labelKey: string;
  bodyKey: string;
}

const V = (
  state: GhostOrderState,
  panel: OrderPanel,
  tone: Tone,
  poll: boolean,
  showInvoice: boolean,
  support: boolean,
): OrderView => ({
  panel,
  tone,
  poll,
  showInvoice,
  support,
  labelKey: `state.${state}.label`,
  bodyKey: `state.${state}.body`,
});

export const ORDER_VIEWS: Readonly<Record<GhostOrderState, OrderView>> = {
  awaiting_payment: V('awaiting_payment', 'pay', 'active', true, true, false),
  confirming: V('confirming', 'progress', 'active', true, false, false),
  paid: V('paid', 'progress', 'ok', true, false, false),
  fulfilled: V('fulfilled', 'esim', 'ok', false, false, false),
  underpaid: V('underpaid', 'problem', 'warn', false, false, true),
  held: V('held', 'problem', 'neutral', false, false, true),
  expired: V('expired', 'closed', 'neutral', false, false, true),
  canceled: V('canceled', 'closed', 'neutral', false, false, false),
  refunded: V('refunded', 'closed', 'neutral', false, false, false),
  failed: V('failed', 'problem', 'warn', false, false, true),
};

const CREDITED: OrderView = {
  panel: 'credited',
  tone: 'ok',
  poll: false,
  showInvoice: false,
  support: false,
  labelKey: 'state.credited.label',
  bodyKey: 'state.credited.body',
};

/** The view for an order; a fulfilled credit top-up is "credited" (no eSIM). */
export const orderView = (state: GhostOrderState, type?: GhostOrder['type']): OrderView =>
  type === 'credit_topup' && state === 'fulfilled'
    ? CREDITED
    : (ORDER_VIEWS[state] ?? ORDER_VIEWS.failed);

/**
 * Whether the refund-address form makes sense: coins arrived (or may have) and the order did not
 * go through. Not once refunded (the address is then only shown).
 */
export function wantsRefundAddress(
  order: Pick<GhostOrder, 'state' | 'invoice' | 'refund'> & { payWith?: GhostOrder['payWith'] },
): boolean {
  if (order.refund?.refundedAt) return false;
  // Paid from credit: refunds go back to credit (staff), no address (409 paid_from_credit).
  if (order.payWith === 'credit') return false;
  switch (order.state) {
    case 'underpaid':
    case 'held':
    case 'failed':
      return true;
    case 'expired':
    case 'canceled':
      return Boolean(order.invoice?.receivedAmount);
    default:
      return false;
  }
}
