import { GhostOrderState } from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import en from '../../../packages/i18n/locales/en/ghostApp.json';
import { ORDER_VIEWS, orderView, wantsRefundAddress } from '../src/lib/order-view';

describe('order state → screen', () => {
  it('covers every state of the contract', () => {
    expect(Object.keys(ORDER_VIEWS).sort()).toEqual([...GhostOrderState.options].sort());
  });

  it.each([
    ['awaiting_payment', 'pay', true, false],
    ['confirming', 'progress', true, false],
    ['paid', 'progress', true, false],
    ['fulfilled', 'esim', false, false],
    ['underpaid', 'problem', false, true],
    ['held', 'problem', false, true],
    ['expired', 'closed', false, true],
    ['canceled', 'closed', false, false],
    ['refunded', 'closed', false, false],
    ['failed', 'problem', false, true],
  ] as const)('%s → %s (poll %s, support %s)', (state, panel, poll, support) => {
    const v = orderView(state);
    expect(v.panel).toBe(panel);
    expect(v.poll).toBe(poll);
    expect(v.support).toBe(support);
    expect(v.showInvoice).toBe(state === 'awaiting_payment');
  });

  it('has EN copy for every state', () => {
    for (const s of GhostOrderState.options) {
      const copy = (en.state as Record<string, { label: string; body: string }>)[s];
      expect(copy?.label, s).toBeTruthy();
      expect(copy?.body, s).toBeTruthy();
    }
  });

  it('asks for a refund address only when coins may have arrived and nothing was delivered', () => {
    const o = (
      state: GhostOrderState,
      received: string | null = null,
      refundedAt: string | null = null,
    ) => ({
      state,
      invoice: received === null ? null : ({ receivedAmount: received } as never),
      refund: refundedAt ? { address: 'x', refundedAt } : null,
    });
    expect(wantsRefundAddress(o('underpaid'))).toBe(true);
    expect(wantsRefundAddress(o('held'))).toBe(true);
    expect(wantsRefundAddress(o('failed'))).toBe(true);
    expect(wantsRefundAddress(o('expired'))).toBe(false);
    expect(wantsRefundAddress(o('expired', '0.0001'))).toBe(true);
    expect(wantsRefundAddress(o('awaiting_payment'))).toBe(false);
    expect(wantsRefundAddress(o('fulfilled'))).toBe(false);
    expect(wantsRefundAddress(o('underpaid', '1', '2026-11-29T10:00:00Z'))).toBe(false);
  });
});
