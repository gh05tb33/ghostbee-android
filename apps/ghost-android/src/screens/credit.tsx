/**
 * GhostBee prepaid credit (EUR, ADR 0135 amendment 2026-11-29): the balance card on the Account
 * tab, the Credit screen (balance, top-up amounts, unpaid top-ups, refund of unused credit,
 * history) and the top-up flow (amount → coin → the usual payment screen). Credit never expires;
 * at most €500 (balance + unpaid top-ups); unused credit can be refunded within 14 days, only to
 * the address it came from (staff pay by hand).
 */
import type { GhostCreditResponse, GhostPlansResponse } from '@ghostbee/shared/ghost';

type CryptoAsset = GhostPlansResponse['assets'][number];
type CreditEntry = GhostCreditResponse['history'][number];

import { useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import {
  belowMinimum,
  creditLimits,
  headroom,
  parseEuros,
  topupAmountError,
  topupProblem,
} from '../lib/credit';
import {
  asApiError,
  errorKey,
  isBusy,
  isReauthRequired,
  isUnauthorized,
  reasonOf,
} from '../lib/errors';
import { dateOnly, money, moneyShort } from '../lib/format';
import { ltr } from '../lib/i18n-core';
import { legalUrl } from '../lib/links';
import { orderView } from '../lib/order-view';
import { api } from '../platform/api';
import { useAccent } from '../state/accent';
import { isPowAbort, useLoad, usePow } from '../state/hooks';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { pendingAction } from '../state/pending';
import { usePlans } from '../state/plans';
import { useSession } from '../state/session';
import { Icon, type IconName } from '../ui/icons';
import {
  Button,
  Field,
  Hud,
  Label,
  Loading,
  Notice,
  PowProgress,
  RowLink,
  Screen,
  SectionHead,
  Segmented,
  Txt,
} from '../ui/kit';
import { openUrl } from '../ui/open';
import { C, S } from '../ui/theme';
import { CoinChip } from './plans';

export const useCredit = () => useLoad(() => api.credit.get());

const pendingOf = (c: GhostCreditResponse) =>
  c.pendingTopups.reduce((x, p) => x + p.amountCents, 0);

/* ------------------------------------------------------------------ account card */

/** Balance card at the top of the Account tab (opens the Credit screen). */
export function CreditCard() {
  const { t, locale } = useI18n();
  const nav = useNav();
  const A = useAccent();
  const credit = useCredit();
  const c = credit.data;
  const balance = c ? money(c.balanceCents, 'EUR', locale) : '…';
  return (
    <RowLink
      icon="wallet"
      title={t('credit.title')}
      subtitle={
        c && pendingOf(c)
          ? t('credit.pendingShort', { amount: money(pendingOf(c), 'EUR', locale) })
          : t('credit.cardHint')
      }
      label={`${t('credit.title')}: ${balance}`}
      trailing={
        <Txt v="h2" tabular color={c?.balanceCents ? A.accent : C.fg} numberOfLines={1}>
          {balance}
        </Txt>
      }
      onPress={() => nav.push({ name: 'credit' })}
    />
  );
}

/* ------------------------------------------------------------------ credit screen */

const KIND_ICON: Record<CreditEntry['kind'], IconName> = {
  topup: 'coins',
  spend: 'deviceSim',
  refund: 'refresh',
  adjust: 'settings',
  expire_none: 'info',
};

export function CreditScreen() {
  const { t, locale } = useI18n();
  const nav = useNav();
  const A = useAccent();
  const credit = useCredit();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const c = credit.data;
  const eur = (cents: number) => money(cents, 'EUR', locale);

  const requestRefund = async () => {
    setBusy(true);
    setMsg(null);
    // The API answers an open request with that request (201), never an error: tell the two apart
    // by what this screen already knew.
    const wasOpen = c?.refundRequest?.status === 'open';
    try {
      const r = await api.credit.refundRequest();
      setMsg({
        text:
          wasOpen && r.request.status === 'open'
            ? t('credit.refund.open')
            : t('credit.refund.sent', { amount: eur(r.request.refundableCents) }),
        tone: 'ok',
      });
      await credit.reload();
    } catch (e) {
      if (isReauthRequired(e)) {
        pendingAction.set('creditRefund', true);
        nav.push({ name: 'reauth', next: 'return' });
        return;
      }
      const reason = reasonOf(e);
      setMsg({
        text: reason === 'nothing_refundable' ? t('credit.refund.nothing') : t(errorKey(e)),
        tone: 'warn',
      });
    } finally {
      setBusy(false);
    }
  };

  // Back from the re-auth screen: send the refund request again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the screen shows again
  useEffect(() => {
    if (pendingAction.take('creditRefund')?.confirmed) void requestRefund();
  }, []);

  if (!c)
    return (
      <Screen title={t('credit.title')}>
        {credit.loading ? (
          <Loading />
        ) : (
          <>
            <Notice text={t(errorKey(credit.error))} tone="warn" />
            <Button icon="refresh" label={t('common.retry')} onPress={() => void credit.reload()} />
          </>
        )}
      </Screen>
    );

  const pending = pendingOf(c);
  const lim = creditLimits(c.limits);
  return (
    <Screen title={t('credit.title')}>
      <Hud eye style={{ gap: S.sm }}>
        <View
          accessible
          accessibilityLabel={`${t('credit.balance')}: ${eur(c.balanceCents)}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}
        >
          <Icon name="wallet" size={26} color={A.accent} />
          <View style={{ flex: 1 }}>
            <Label>{t('credit.balance')}</Label>
            <Txt v="title" tabular numberOfLines={1}>
              {eur(c.balanceCents)}
            </Txt>
          </View>
        </View>
        <Txt v="small">{limitNote(lim, t, locale)}</Txt>
      </Hud>

      <View style={{ gap: S.sm }}>
        <SectionHead label={t('credit.topup.title')} icon="coins" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>
          {lim.presetsCents.map((a) => {
            const ok = topupProblem(a, lim, c.balanceCents, pending) === null;
            return (
              <Button
                key={a}
                small
                label={moneyShort(a, 'EUR', locale)}
                disabled={!ok}
                hint={ok ? t('credit.topup.hint') : t('credit.limitReached')}
                onPress={() => nav.push({ name: 'topup', amountCents: a })}
              />
            );
          })}
          <Button
            small
            icon="coins"
            label={t('credit.topup.other')}
            disabled={headroom(lim, c.balanceCents, pending) < lim.minTopupCents}
            onPress={() => nav.push({ name: 'topup' })}
          />
        </View>
      </View>

      {c.pendingTopups.length ? (
        <View>
          <SectionHead label={t('credit.pending')} icon="clock" />
          {c.pendingTopups.map((p) => {
            const state = t(orderView(p.state).labelKey);
            const title = t('credit.topup.order', {
              amount: moneyShort(p.amountCents, 'EUR', locale),
            });
            return (
              <RowLink
                key={p.orderId}
                dense
                icon="clock"
                title={title}
                label={`${title}, ${state}`}
                trailing={
                  <Txt v="small" numberOfLines={1}>
                    {state}
                  </Txt>
                }
                onPress={() => nav.push({ name: 'order', id: p.orderId })}
              />
            );
          })}
        </View>
      ) : null}

      <Hud style={{ gap: S.sm }}>
        <SectionHead label={t('credit.refund.title')} icon="refresh" />
        <Txt v="small">{t('credit.refund.rule', { days: c.limits.refundWindowDays })}</Txt>
        {c.refundable.cents > 0 ? (
          <Txt color={C.fg} tabular>
            {t('credit.refund.available', {
              amount: eur(c.refundable.cents),
              date: dateOnly(c.refundable.topups[c.refundable.topups.length - 1]!.until, locale),
            })}
          </Txt>
        ) : null}
        {c.refundRequest ? (
          <Txt v="small" color={C.fg}>
            {t(`credit.refund.status.${c.refundRequest.status}`, {
              date: dateOnly(c.refundRequest.requestedOn, locale),
            })}
          </Txt>
        ) : null}
        <Button
          icon="refresh"
          label={t('credit.refund.request')}
          disabled={c.refundable.cents <= 0 || c.refundRequest?.status === 'open'}
          busy={busy}
          onPress={() =>
            Alert.alert(
              t('credit.refund.title'),
              t('credit.refund.confirm', { amount: eur(c.refundable.cents) }),
              [
                { text: t('common.cancel'), style: 'cancel' },
                { text: t('credit.refund.request'), onPress: () => void requestRefund() },
              ],
              { cancelable: true },
            )
          }
        />
        {msg ? <Notice small text={msg.text} tone={msg.tone} /> : null}
      </Hud>

      <View>
        <SectionHead label={t('credit.history')} icon="receipt" />
        {c.history.length === 0 ? (
          <Txt v="small" style={{ paddingTop: S.sm }}>
            {t('credit.historyEmpty')}
          </Txt>
        ) : (
          c.history.map((h, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: ledger rows have no id; the list is static per load
            <HistoryRow key={`${h.date}-${h.kind}-${i}`} h={h} />
          ))
        )}
      </View>
    </Screen>
  );
}

/** One ledger line: kind icon, kind + date (+ order number), ±amount. */
function HistoryRow({ h }: { h: CreditEntry }) {
  const { t, locale } = useI18n();
  const sign = h.amountCents > 0 ? '+' : h.amountCents < 0 ? '−' : '';
  const amount = `${sign}${money(Math.abs(h.amountCents), 'EUR', locale)}`;
  const kind = t(`credit.kind.${h.kind}`);
  const meta = [dateOnly(h.date, locale), h.orderNumber ? ltr(h.orderNumber) : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <View accessible accessibilityLabel={`${kind}, ${amount}, ${meta}`} style={styles.history}>
      <Icon name={KIND_ICON[h.kind]} size={18} color={C.dim} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt color={C.fg} numberOfLines={1}>
          {kind}
        </Txt>
        <Txt v="small" tabular numberOfLines={1}>
          {meta}
        </Txt>
      </View>
      <Txt tabular color={h.amountCents > 0 ? C.fg : C.muted} numberOfLines={1}>
        {amount}
      </Txt>
    </View>
  );
}

/* ------------------------------------------------------------------ top-up */

export function TopupScreen({ amountCents }: { amountCents?: number }) {
  const { t, locale } = useI18n();
  const nav = useNav();
  const { forget } = useSession();
  const plans = usePlans();
  const credit = useCredit();
  const pow = usePow();
  const c = credit.data;
  const lim = creditLimits(c?.limits ?? plans.data?.credit);
  const isPreset = (a: number | undefined) => a !== undefined && lim.presetsCents.includes(a);
  const [preset, setPreset] = useState<number | null>(isPreset(amountCents) ? amountCents! : null);
  const [other, setOther] = useState(
    amountCents !== undefined && !isPreset(amountCents) ? String(Math.ceil(amountCents / 100)) : '',
  );
  const [asset, setAsset] = useState<CryptoAsset['id'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const assets = plans.data?.assets ?? [];
  const eur = (cents: number) => moneyShort(cents, 'EUR', locale);
  const balance = c?.balanceCents ?? 0;
  const pending = c ? pendingOf(c) : 0;
  const room = headroom(lim, balance, pending);
  const typed = parseEuros(other);
  const amount = preset ?? (typed !== null && Number.isFinite(typed) ? typed : null);
  const problem =
    typed !== null && Number.isNaN(typed)
      ? 'whole'
      : amount !== null
        ? topupProblem(amount, lim, balance, pending)
        : null;
  const problemText =
    problem === 'whole'
      ? t('credit.topup.whole')
      : problem === 'min'
        ? t('credit.topup.tooLow', { min: eur(lim.minTopupCents) })
        : problem === 'max'
          ? t('credit.topup.tooHigh', { max: eur(lim.maxTopupCents) })
          : problem === 'headroom'
            ? t('credit.topup.headroom', { room: eur(room), max: eur(lim.maxBalanceCents) })
            : null;
  const usable = (x: CryptoAsset) =>
    x.enabled && (x.minOrderEurCents === 0 || (amount ?? 0) >= x.minOrderEurCents);
  const ready = amount !== null && problem === null && asset !== null;

  const create = async () => {
    if (!ready || amount === null || !asset) return;
    setBusy(true);
    setError(null);
    try {
      const solved = await pow.solve('checkout');
      const order = await api.credit.topup({
        // Any whole-euro amount within the limits (owner 2026-11-29); the type follows the API.
        body: { amountCents: amount as never, asset, pow: solved },
      });
      nav.replace({ name: 'order', id: order.id, initial: order });
    } catch (e) {
      if (isPowAbort(e)) return;
      if (isUnauthorized(e)) {
        await forget();
        return;
      }
      const reason = reasonOf(e);
      const bad = topupAmountError(e, amount);
      const low = belowMinimum(e);
      const sym = (id: string | null) => assets.find((x) => x.id === id)?.symbol ?? '';
      setError(
        bad
          ? bad.problem === 'whole'
            ? t('credit.topup.whole')
            : bad.problem === 'min'
              ? t('credit.topup.tooLow', { min: eur(bad.minTopupCents ?? lim.minTopupCents) })
              : t('credit.topup.tooHigh', { max: eur(bad.maxTopupCents ?? lim.maxTopupCents) })
          : low
            ? t('checkout.belowMinimumCoin', {
                symbol: sym(low.asset ?? asset),
                price: money(low.minOrderEurCents, 'EUR', locale),
              })
            : reason === 'credit_limit'
              ? t('credit.limitReached')
              : reason === 'too_many_open_orders'
                ? t('checkout.tooMany')
                : isBusy(e)
                  ? t('checkout.busy')
                  : asApiError(e)?.code === 'crypto_unavailable'
                    ? t('checkout.cryptoUnavailable')
                    : t(errorKey(e)),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={
        amount !== null && problem === null
          ? t('credit.topup.screen', { amount: eur(amount) })
          : t('credit.topup.title')
      }
      footer={
        <>
          <PowProgress pow={pow} />
          {error ? <Notice small text={error} tone="warn" /> : null}
          <Button
            kind="eye"
            label={t('checkout.create')}
            hint={
              amount === null || problem
                ? t('credit.topup.pickAmount')
                : !asset
                  ? t('checkout.pickAsset')
                  : undefined
            }
            disabled={!ready}
            busy={busy}
            onPress={create}
          />
        </>
      }
    >
      <View style={{ gap: S.sm }}>
        <SectionHead label={t('credit.topup.amount')} icon="wallet" />
        <Segmented
          label={t('credit.topup.amount')}
          value={preset === null ? '' : String(preset)}
          onChange={(k) => {
            setPreset(Number(k));
            setOther('');
          }}
          options={lim.presetsCents.map((a) => {
            const p = topupProblem(a, lim, balance, pending);
            return {
              key: String(a),
              label: eur(a),
              disabled: p !== null,
              hint: p ? t('credit.limitReached') : undefined,
            };
          })}
        />
        <Field
          label={t('credit.topup.other')}
          hint={t('credit.topup.otherHint', {
            min: eur(lim.minTopupCents),
            max: eur(Math.min(lim.maxTopupCents, room)),
          })}
          error={preset === null ? problemText : null}
          value={other}
          onChangeText={(v) => {
            // Kept as typed: a decimal or a separator is refused ("Whole euros only"), never
            // stripped into another amount.
            setOther(v.slice(0, 12));
            setPreset(null);
          }}
          keyboardType="number-pad"
          inputMode="numeric"
          maxLength={12}
        />
        <Txt v="small" tabular>
          {t('credit.topup.after', {
            balance: eur(balance),
            room: eur(Math.min(room, lim.maxTopupCents)),
          })}
        </Txt>
      </View>

      <View style={{ gap: S.sm }}>
        <SectionHead label={t('checkout.asset')} icon="coins" />
        <Txt v="small">{t('checkout.assetNote')}</Txt>
        {assets.length === 0 ? <Notice small text={t('checkout.noAssets')} tone="warn" /> : null}
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={t('checkout.asset')}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}
        >
          {assets.map((a) => {
            const ok = usable(a);
            return (
              <CoinChip
                key={a.id}
                asset={a}
                selected={asset === a.id && ok}
                disabled={!ok}
                detail={
                  ok
                    ? undefined
                    : t('checkout.minOrder', { price: money(a.minOrderEurCents, 'EUR', locale) })
                }
                onPress={() => setAsset(a.id)}
              />
            );
          })}
        </View>
      </View>

      <View style={{ gap: S.xs }}>
        <Txt v="small">{limitNote(lim, t, locale)}</Txt>
        <Txt v="small">{t('credit.topup.terms')}</Txt>
        <Txt v="small">{t('credit.refund.rule', { days: c?.limits.refundWindowDays ?? 14 })}</Txt>
        <Button
          small
          kind="link"
          label={t('checkout.terms')}
          hint={t('common.externalLink')}
          onPress={() => openUrl(legalUrl(locale, 'terms'))}
        />
      </View>
    </Screen>
  );
}

/** "Top up from €25 to €2,000. Balance up to €2,500. Credit never expires." */
export function limitNote(
  lim: ReturnType<typeof creditLimits>,
  t: ReturnType<typeof useI18n>['t'],
  locale: ReturnType<typeof useI18n>['locale'],
): string {
  const e = (c: number) => moneyShort(c, 'EUR', locale);
  return t('credit.limitNote', {
    min: e(lim.minTopupCents),
    max: e(lim.maxTopupCents),
    balance: e(lim.maxBalanceCents),
  });
}

const styles = StyleSheet.create({
  history: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    paddingVertical: S.sm,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
});
