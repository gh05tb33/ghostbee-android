/**
 * My eSIMs (orders list) and one order: payment (address, amount, memo, QR, wallet link,
 * countdown, status polling that stops by itself), progress, the eSIM (activation code with Copy,
 * ICCID, usage, Settings shortcuts, how-to), problems (calm copy, support, refund address).
 */
import type { GhostAutoRenewMode, GhostOrder, GhostOrderSummary } from '@ghostbee/shared/ghost';

type CryptoInvoice = NonNullable<GhostOrder['invoice']>;

import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, PixelRatio, StyleSheet, Switch, View } from 'react-native';
import { addressProblem } from '../lib/address';
import { autoExtendView } from '../lib/auto-extend';
import { autoRenewView, RENEW_MODES } from '../lib/auto-renew';
import { breakAfterDollar, codeFit, longestSegment } from '../lib/code-fit';
import { SUPPORT_EMAIL } from '../lib/config';
import {
  type CreditLimits,
  creditLimits,
  shortBy,
  suggestTopup,
  topupLimitReached,
} from '../lib/credit';
import {
  asApiError,
  errorKey,
  isReauthRequired,
  isUnauthorized,
  reasonOf,
  refundAddressErrorKey,
} from '../lib/errors';
import { type EsimBlocker, esimBlocker } from '../lib/esim-ready';
import {
  countdown,
  dataAmount,
  dateOnly,
  dateTime,
  days as dayCount,
  days,
  money,
  moneyShort,
  timeOfDay,
} from '../lib/format';
import { ltr } from '../lib/i18n-core';
import { esimGuideUrl, NETWORK_SETTINGS_ACTIONS, SIM_SETTINGS_ACTIONS } from '../lib/links';
import { notOfferedDays } from '../lib/nonstop';
import { orderView, wantsRefundAddress } from '../lib/order-view';
import { planText } from '../lib/plan-label';
import { createPoller } from '../lib/polling';
import { api } from '../platform/api';
import { clipboard, esimReadiness, openSettings, useSecureScreen } from '../platform/secure';
import { useAccent } from '../state/accent';
import { useLoad, useNow } from '../state/hooks';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { pendingAction } from '../state/pending';
import { usePlans } from '../state/plans';
import { useSession } from '../state/session';
import { useStatus } from '../state/status';
import { CoinMark, Icon, type IconName } from '../ui/icons';
import {
  Button,
  Chip,
  Expander,
  Field,
  Hud,
  Label,
  Loading,
  Notice,
  Progress,
  RowLink,
  Screen,
  Segmented,
  Term,
  Txt,
} from '../ui/kit';
import { openUrl } from '../ui/open';
import { Qr } from '../ui/qr';
import { C, S } from '../ui/theme';
import { PurchasePhraseCard } from './phrase-check';
import { useDestinationLabel } from './plans';

/* ------------------------------------------------------------------ list */

export function EsimsTab() {
  const { t, locale } = useI18n();
  const nav = useNav();
  const label = useDestinationLabel();
  const list = useLoad(() => api.orders());
  const items = list.data?.items ?? [];
  return (
    <Screen title={t('esims.title')}>
      {list.loading && !list.data ? (
        <Loading />
      ) : list.error && !list.data ? (
        <>
          <Notice text={`${t('esims.error')} ${t(errorKey(list.error))}`} tone="warn" />
          <Button icon="refresh" label={t('common.retry')} onPress={() => void list.reload()} />
        </>
      ) : items.length === 0 ? (
        <Hud>
          <Txt>{t('esims.empty')}</Txt>
          <Button
            kind="eye"
            label={t('esims.browse')}
            onPress={() => nav.replace({ name: 'tabs', tab: 'plans' })}
          />
        </Hud>
      ) : (
        <View>
          {items.map((o: GhostOrderSummary) => {
            const topup = o.type === 'credit_topup';
            const title = topup
              ? t('credit.topup.order', { amount: moneyShort(o.totalCents, 'EUR', locale) })
              : `${label({
                  id: o.destination.id,
                  kind: o.destination.id.startsWith('r:') ? 'region' : 'country',
                  name: o.destination.name,
                })} · ${planText(o.plan, locale, t)}`;
            const v = orderView(o.state, o.type);
            const state = t(v.labelKey);
            return (
              <RowLink
                key={o.id}
                icon={topup ? 'wallet' : o.plan.kind === 'daily' ? 'infinity' : 'deviceSim'}
                title={title}
                subtitle={`${t('esims.order', { number: ltr(o.number) })} · ${dateOnly(o.createdAt, locale)}`}
                label={`${title}, ${state}`}
                trailing={
                  <View style={{ alignItems: 'flex-end', gap: S.xs }}>
                    <Chip label={state} tone={v.tone} />
                    {autoOn(o) ? (
                      <Chip
                        label={t(o.plan.kind === 'daily' ? 'autoExtend.chip' : 'autoRenew.chip')}
                        icon="refresh"
                        tone="ok"
                      />
                    ) : null}
                  </View>
                }
                onPress={() => nav.push({ name: 'order', id: o.id })}
              />
            );
          })}
          <View style={{ paddingTop: S.md }}>
            <Button
              small
              icon="refresh"
              label={t('common.refresh')}
              onPress={() => void list.reload()}
              busy={list.loading}
            />
          </View>
        </View>
      )}
    </Screen>
  );
}

/**
 * Auto-renew / auto-extend on, for the list chip. The list rows (GhostOrderSummary) may carry
 * `autoRenew` / `autoExtend` (read loosely: older responses don't).
 */
const autoOn = (o: GhostOrderSummary) => {
  const x = o as GhostOrderSummary & {
    autoRenew?: { on: boolean } | null;
    autoExtend?: { on: boolean } | null;
  };
  return Boolean(x.autoRenew?.on || x.autoExtend?.on);
};

/* ------------------------------------------------------------------ one order */

export function OrderScreen({ id, initial }: { id: string; initial?: GhostOrder }) {
  const { t, locale } = useI18n();
  const nav = useNav();
  const { forget } = useSession();
  const plans = usePlans();
  const label = useDestinationLabel();
  const [order, setOrder] = useState<GhostOrder | null>(initial ?? null);
  const [error, setError] = useState<unknown>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(initial ? Date.now() : null);
  const [polling, setPolling] = useState(false);
  const [checking, setChecking] = useState(false);

  const poller = useMemo(
    () =>
      createPoller<GhostOrder>({
        fetch: () => api.order({ params: { id } }),
        stateOf: (o) => ({ state: o.state, expiresAt: o.invoice?.expiresAt }),
        onValue: (o) => {
          setOrder(o);
          setError(null);
          setCheckedAt(Date.now());
        },
        onError: (e) => {
          if (isUnauthorized(e)) void forget();
          setError(e);
        },
        onStop: () => setPolling(false),
        retryAfterOf: (e) => asApiError(e)?.retryAfter,
      }),
    [id, forget],
  );
  useEffect(() => () => poller.stop(), [poller]);

  const startPolling = (o: GhostOrder) => {
    poller.start(o);
    setPolling(poller.running);
  };

  const check = async () => {
    setChecking(true);
    try {
      const o = await api.order({ params: { id } });
      setOrder(o);
      setError(null);
      setCheckedAt(Date.now());
      startPolling(o);
    } catch (e) {
      if (isUnauthorized(e)) await forget();
      setError(e);
    } finally {
      setChecking(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: first load / start once
  useEffect(() => {
    if (initial) startPolling(initial);
    else void check();
  }, []);

  const status = useStatus();
  const view = order ? orderView(order.state, order.type) : null;
  const esimState = order?.esim?.state;
  // A new eSIM: the header follows it (ready → installed → active). While it is not active yet,
  // look again every 15 s for up to 20 minutes on this screen only.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh on state changes only
  useEffect(() => {
    if (order?.state === 'fulfilled') status.refresh();
  }, [order?.state, esimState]);
  useEffect(() => {
    if (esimState !== 'ready' && esimState !== 'installed') return;
    const until = Date.now() + 20 * 60_000;
    const timer = setInterval(() => {
      if (Date.now() > until) return clearInterval(timer);
      api
        .order({ params: { id } })
        .then((o) => {
          setOrder(o);
          setCheckedAt(Date.now());
        })
        .catch(() => {});
    }, 15_000);
    return () => clearInterval(timer);
  }, [esimState, id]);
  const secure = useSecureScreen(view?.panel === 'esim' && Boolean(order?.esim?.activationCode));

  if (!order || !view) {
    return (
      <Screen title={t('pay.title')}>
        {error ? (
          <>
            <Notice text={t(errorKey(error))} tone="warn" />
            <Button label={t('common.retry')} onPress={check} busy={checking} />
          </>
        ) : (
          <Loading />
        )}
      </Screen>
    );
  }

  const name = label({
    id: order.destination.id,
    kind: order.destination.id.startsWith('r:') ? 'region' : 'country',
    name: order.destination.name,
  });
  const topup = order.type === 'credit_topup';
  const plan = planText(order.plan, locale, t);
  const headline = topup
    ? t('credit.topup.order', { amount: moneyShort(order.totalCents, 'EUR', locale) })
    : `${name} · ${plan}`;
  const pending = view.panel === 'pay' || view.panel === 'progress';

  const totalLine = `${t('esims.order', { number: ltr(order.number) })} · ${money(order.totalCents, 'EUR', locale)}`;
  const head = (
    <View style={{ gap: S.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm, flexWrap: 'wrap' }}>
        {order.esim ? (
          <Chip
            icon={order.esim.state === 'active' ? 'antenna' : 'deviceSim'}
            label={t(`esimState.${order.esim.state}`)}
            tone={
              order.esim.state === 'active'
                ? 'active'
                : order.esim.state === 'depleted' || order.esim.state === 'expired'
                  ? 'warn'
                  : 'ok'
            }
          />
        ) : (
          <Chip label={t(view.labelKey)} tone={view.tone} />
        )}
        {view.panel === 'pay' && order.invoice ? (
          <Countdown expiresAt={order.invoice.expiresAt} />
        ) : null}
      </View>
      <Txt v="h2" numberOfLines={2}>
        {headline}
      </Txt>
      {view.panel === 'pay' ? null : (
        <Txt v="small" tabular>
          {totalLine}
        </Txt>
      )}
      <Txt v="small" accessibilityLiveRegion="polite">
        {order.esim ? t(`esimState.body.${order.esim.state}`) : t(view.bodyKey)}
      </Txt>
    </View>
  );

  return (
    <Screen
      title={
        view.panel === 'esim'
          ? t('esim.title')
          : topup
            ? t('credit.topup.screen', { amount: moneyShort(order.totalCents, 'EUR', locale) })
            : t('pay.title')
      }
    >
      {view.panel === 'pay' && order.invoice ? (
        <PayPanel invoice={order.invoice} head={head} />
      ) : view.panel === 'esim' && order.esim ? (
        <>
          <EsimPanel order={order} head={head} secure={secure} />
          {order.autoExtend ? <AutoExtendCard order={order} onChange={setOrder} /> : null}
          {order.autoRenew ? <AutoRenewCard order={order} onChange={setOrder} /> : null}
        </>
      ) : view.panel === 'credited' ? (
        <Hud eye>
          {head}
          <Button
            icon="wallet"
            label={t('credit.open')}
            onPress={() => nav.replace({ name: 'credit' })}
          />
        </Hud>
      ) : (
        <Hud eye={view.tone !== 'neutral'}>
          {head}
          {view.panel === 'progress' && order.invoice ? (
            <ProgressPanel invoice={order.invoice} />
          ) : null}
        </Hud>
      )}

      {/* Money at stake: once, remind to check the recovery phrase (lib/phrase-check.ts). */}
      <PurchasePhraseCard paid={order.state === 'paid' || order.state === 'fulfilled'} />

      {pending ? (
        <View style={{ gap: S.sm }}>
          {!polling ? <Notice small text={t('pay.paused')} /> : null}
          {error ? <Notice small text={t(errorKey(error))} tone="warn" /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md, flexWrap: 'wrap' }}>
            <Button
              small
              icon="refresh"
              label={t('pay.checkNow')}
              onPress={check}
              busy={checking}
            />
            {checkedAt ? (
              <Txt v="small" tabular numberOfLines={1} style={{ flexShrink: 1 }}>
                {t('pay.checked', { time: timeOfDay(checkedAt, locale) })}
              </Txt>
            ) : null}
          </View>
        </View>
      ) : null}

      {view.panel === 'pay' && order.invoice ? (
        <Expander title={t('pay.details')} icon="receipt">
          <Detail label={t('pay.order')} value={ltr(order.number)} />
          <Detail label={t('checkout.total')} value={money(order.totalCents, 'EUR', locale)} />
          <Detail
            label={t('pay.network')}
            value={
              plans.data?.assets.find((a) => a.id === order.invoice?.asset)?.networkName ??
              order.invoice.network
            }
          />
        </Expander>
      ) : null}

      {wantsRefundAddress(order) ? <RefundForm order={order} onSaved={setOrder} /> : null}
      {order.refund?.refundedAt ? (
        <Notice
          text={t('refund.refundedOn', { date: dateOnly(order.refund.refundedAt, locale) })}
          tone="ok"
        />
      ) : null}
      {view.support ? (
        <Txt v="small">
          {t('common.support', { email: SUPPORT_EMAIL, number: ltr(order.number) })}
        </Txt>
      ) : null}
    </Screen>
  );
}

/** Label / value line in a details list. */
function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ gap: 2 }}>
      <Txt v="label">{label}</Txt>
      <Txt v={mono ? 'code' : 'body'} color={C.fg} tabular selectable={mono}>
        {value}
      </Txt>
    </View>
  );
}

/** "Price fixed for 29:37" as a chip with a clock (red in the last 5 minutes). */
function Countdown({ expiresAt }: { expiresAt: string }) {
  const { t } = useI18n();
  const now = useNow(1000);
  const left = Date.parse(expiresAt) - now;
  return (
    // Visually just the clock and "29:37" (fits next to the status); TalkBack reads the sentence.
    <View
      accessible
      accessibilityLabel={
        left > 0 ? t('pay.expiresIn', { time: countdown(left) }) : t('pay.expired')
      }
      accessibilityLiveRegion="none"
    >
      <Chip
        icon="clock"
        tone={left <= 5 * 60_000 ? 'warn' : 'neutral'}
        label={left > 0 ? countdown(left) : t('pay.expired')}
      />
    </View>
  );
}

/* ------------------------------------------------------------------ payment */

/** Copy button with its own feedback ("Copied", or the 60 s clear notice for the code). */
function CopyButton({
  value,
  sensitive = false,
  what,
}: {
  value: string;
  sensitive?: boolean;
  /** What is copied, for TalkBack ("Copy address"). */
  what: string;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    const ok = await clipboard.copy(value, sensitive);
    setState(ok ? 'ok' : 'fail');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 4000);
  };
  return (
    <View style={{ gap: S.xs }}>
      <Button
        small
        icon={state === 'ok' ? 'check' : 'copy'}
        label={state === 'ok' ? t('common.copied') : t('common.copy')}
        a11yLabel={state === 'ok' ? t('common.copied') : t('common.copyWhat', { what })}
        onPress={copy}
      />
      {state === 'fail' ? (
        <Txt v="small" color={C.red} accessibilityLiveRegion="polite">
          {t('common.copyFailed')}
        </Txt>
      ) : state === 'ok' && sensitive ? (
        <Txt v="small" accessibilityLiveRegion="polite">
          {t('esim.copiedCode')}
        </Txt>
      ) : null}
    </View>
  );
}

/** One copyable value: label, the value (mono, selectable, LTR) and Copy at the end. */
function CopyField({
  label,
  value,
  big,
  sensitive,
  suffix,
}: {
  label: string;
  value: string;
  big?: boolean;
  sensitive?: boolean;
  suffix?: string;
}) {
  return (
    <View style={styles.field}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="label">{label}</Txt>
        <Txt
          v={big ? 'codeLg' : 'code'}
          color={C.fg}
          selectable
          tabular
          accessibilityLabel={`${label}: ${value}${suffix ? ` ${suffix}` : ''}`}
          style={[
            { writingDirection: 'ltr', textAlign: 'left' },
            big && { fontSize: 22, lineHeight: 30 },
          ]}
        >
          {value}
          {suffix ? <Txt v={big ? 'codeLg' : 'code'} color={C.muted}>{` ${suffix}`}</Txt> : null}
        </Txt>
      </View>
      <CopyButton value={value} sensitive={sensitive} what={label} />
    </View>
  );
}

/**
 * Everything needed to pay in ONE card above the fold: status + countdown, amount (Copy),
 * address (Copy), memo when TON needs one, the network warning and the QR. Wallet link below.
 */
function PayPanel({ invoice, head }: { invoice: CryptoInvoice; head: React.ReactNode }) {
  const A = useAccent();
  const { t } = useI18n();
  const plans = usePlans();
  const [walletMsg, setWalletMsg] = useState(false);
  const asset = plans.data?.assets.find((a) => a.id === invoice.asset);
  const symbol = asset?.symbol ?? invoice.asset.split('-')[0]!.toUpperCase();
  const network = asset?.networkName ?? invoice.network;

  return (
    <View style={{ gap: S.md }}>
      <Hud eye style={{ gap: S.md }}>
        {head}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
          <CoinMark symbol={symbol} network={invoice.network} size={22} />
          <Label color={A.accent} style={{ flexShrink: 1 }}>
            {t('pay.send')}
          </Label>
        </View>
        <CopyField
          big
          label={`${t('pay.amount')} (${symbol})`}
          value={invoice.amount}
          suffix={symbol}
        />
        <CopyField label={t('pay.address')} value={invoice.address} />
        {invoice.memo ? (
          <>
            <CopyField big label={t('pay.memo')} value={invoice.memo} />
            <Notice small text={t('pay.memoWarn')} tone="warn" />
          </>
        ) : null}
        <Notice small text={t('pay.onlyThis', { symbol, network })} tone="warn" />
        <View style={{ alignItems: 'center', gap: S.xs }}>
          <Qr
            value={invoice.paymentUri}
            size={168}
            label={t('pay.qrLabel', { amount: invoice.amount, symbol })}
          />
          <Txt v="small" center>
            {t('pay.qr')}
          </Txt>
        </View>
      </Hud>
      <Button
        icon="wallet"
        label={t('pay.openWallet')}
        onPress={async () => setWalletMsg(!(await openUrl(invoice.paymentUri)))}
      />
      {walletMsg ? <Notice small text={t('pay.noWallet')} /> : null}
    </View>
  );
}

function ProgressPanel({ invoice }: { invoice: CryptoInvoice }) {
  const { t } = useI18n();
  const plans = usePlans();
  const symbol = plans.data?.assets.find((a) => a.id === invoice.asset)?.symbol ?? '';
  const n = Math.min(invoice.confirmations, invoice.confirmationsRequired);
  return (
    <View style={{ gap: S.md }}>
      {invoice.receivedAmount ? (
        <Txt color={C.fg} tabular>
          {t('pay.received', { amount: invoice.receivedAmount, symbol })}
        </Txt>
      ) : null}
      <Progress
        fraction={invoice.confirmationsRequired ? n / invoice.confirmationsRequired : 0}
        label={t('pay.confirmations', { n, m: invoice.confirmationsRequired })}
      />
      {invoice.txHash || invoice.explorerUrl ? (
        <Expander title={t('pay.tx')} icon="link">
          {invoice.txHash ? <Detail mono label={t('pay.tx')} value={invoice.txHash} /> : null}
          {invoice.explorerUrl ? (
            <Button
              small
              kind="link"
              icon="externalLink"
              label={t('pay.explorer')}
              hint={t('common.externalLink')}
              onPress={() => openUrl(invoice.explorerUrl!)}
            />
          ) : null}
        </Expander>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ eSIM */

/**
 * Above the fold: the activation code with Copy and "Open SIM settings"; then ICCID and data as
 * a two-column stats row; the install steps folded into an expander.
 */
function EsimPanel({
  order,
  head,
  secure,
}: {
  order: GhostOrder;
  head: React.ReactNode;
  /** FLAG_SECURE confirmed: until then the code is a placeholder (no unprotected frame). */
  secure: boolean;
}) {
  const A = useAccent();
  const { t, locale } = useI18n();
  const esim = order.esim!;
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [blocker, setBlocker] = useState<EsimBlocker | null>(null);
  const steps = t('esim.howto.steps', { returnObjects: true }) as unknown as string[];
  const open = async (actions: string[]) => setSettingsFailed(!(await openSettings(actions)));
  // eSIM support off / a secondary user (no permission needed); checked again when the app comes
  // back from Settings.
  useEffect(() => {
    let live = true;
    const check = () =>
      void esimReadiness().then((r) => {
        if (live) setBlocker(esimBlocker(r));
      });
    check();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check();
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  const settingsButton =
    blocker === 'supportOff' ? (
      <Button
        kind="eye"
        icon="settings"
        label={t('esim.openNetwork')}
        onPress={() => open(NETWORK_SETTINGS_ACTIONS)}
      />
    ) : blocker === 'secondaryUser' ? null : (
      <Button
        kind="eye"
        icon="deviceSim"
        label={t('esim.openSims')}
        onPress={() => open(SIM_SETTINGS_ACTIONS)}
      />
    );
  const total = esim.dataTotalMb || 0;
  /** Nonstop: the daily allowance (MB) instead of a pool. */
  const daily = order.plan.kind === 'daily' ? order.plan.dailyMb : null;
  /** An automatic renewal delivered as a NEW eSIM: it has to be installed like the first one. */
  const newEsim = order.renewal?.delivery === 'new_esim';
  return (
    <View style={{ gap: S.md }}>
      <Hud eye style={{ gap: S.md }}>
        {head}
        {order.renewal ? (
          <Notice
            tone={newEsim ? 'warn' : 'ok'}
            text={
              newEsim
                ? t('renewal.newEsim', { number: ltr(order.renewal.ofOrderNumber) })
                : t('renewal.sameEsim', { number: ltr(order.renewal.ofOrderNumber) })
            }
          />
        ) : null}
        {esim.activationCode ? (
          <>
            <View style={styles.code}>
              <Txt v="label">{t('esim.code')}</Txt>
              {secure ? (
                <CodeLine code={esim.activationCode} label={t('esim.code')} prompt={A.accent} />
              ) : (
                <Txt v="codeLg" accessibilityElementsHidden>
                  {'$\u00a0••••••••'}
                </Txt>
              )}
            </View>
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: S.sm,
                alignItems: 'flex-start',
              }}
            >
              <CopyButton value={esim.activationCode} sensitive what={t('esim.code')} />
              {settingsButton ? <View style={{ flexGrow: 1 }}>{settingsButton}</View> : null}
            </View>
            <Txt v="small">{t('esim.secure')}</Txt>
          </>
        ) : (
          settingsButton
        )}
        {blocker ? (
          <Notice
            small
            tone="warn"
            text={t(blocker === 'supportOff' ? 'esim.supportOff' : 'esim.secondaryUser')}
          />
        ) : null}
        {settingsFailed ? <Notice small text={t('esim.settingsFailed')} tone="warn" /> : null}
      </Hud>

      <View style={{ flexDirection: 'row', gap: S.sm }}>
        {esim.iccid ? (
          <Stat label={t('esim.iccid')} icon="deviceSim">
            <Txt
              v="code"
              color={C.fg}
              selectable
              tabular
              style={{ writingDirection: 'ltr', textAlign: 'left', fontSize: 13, lineHeight: 19 }}
            >
              {esim.iccid.replace(/(.{4})(?=.)/g, '$1 ')}
            </Txt>
          </Stat>
        ) : null}
        {daily ? (
          // Nonstop is a daily allowance, not a pool: "2 GB a day · 3 days", no pooled total.
          <Stat label={t('esim.dailyAllowance')} icon="gauge">
            <Txt v="h2" tabular numberOfLines={1}>
              {t('nonstop.perDay', { price: dataAmount(daily, locale, t) })}
            </Txt>
            <Txt v="small" tabular>
              {t('esim.dailyNote', { days: days(esim.validityDays, t) })}
            </Txt>
          </Stat>
        ) : (
          <Stat label={t('esim.dataLeft')} icon="gauge">
            <Txt v="h2" tabular numberOfLines={1}>
              {dataAmount(esim.dataLeftMb, locale, t)}
            </Txt>
            <Progress
              fraction={total ? esim.dataUsedMb / total : 0}
              label={t('esim.usage', {
                used: dataAmount(esim.dataUsedMb, locale, t),
                total: dataAmount(esim.dataTotalMb, locale, t),
              })}
            />
          </Stat>
        )}
      </View>
      <Txt v="small">
        {esim.expiresAt
          ? t('esim.expires', { date: dateOnly(esim.expiresAt, locale) })
          : t('esim.validity', { days: days(esim.validityDays, t) })}
        {esim.usageAt ? ` · ${t('esim.usageAt', { time: dateTime(esim.usageAt, locale) })}` : ''}
      </Txt>

      <Expander
        title={t('esim.howto.title')}
        icon="info"
        initiallyOpen={newEsim && esim.state === 'ready'}
      >
        {Array.isArray(steps)
          ? steps.map((s, i) => (
              <View key={s} style={{ flexDirection: 'row', gap: S.sm }}>
                <Txt v="code" color={A.accent} tabular>
                  {String(i + 1).padStart(2, '0')}
                </Txt>
                <Txt style={{ flex: 1 }}>{s}</Txt>
              </View>
            ))
          : null}
        <Button
          icon="settings"
          label={t('esim.openNetwork')}
          onPress={() => open(NETWORK_SETTINGS_ACTIONS)}
        />
        <Button
          small
          kind="link"
          icon="externalLink"
          label={t('esim.guide')}
          hint={t('common.externalLink')}
          onPress={() => openUrl(esimGuideUrl(locale))}
        />
      </Expander>
    </View>
  );
}

/**
 * The activation code on ONE line: the mono size that fits the width (lib/code-fit.ts), down to
 * 70 %; only a code too long even then wraps, and only right after a `$`.
 */
function CodeLine({ code, label, prompt }: { code: string; label: string; prompt: string }) {
  const [width, setWidth] = useState(0);
  // 4 % slack for glyph side bearings and rounding.
  const fit = codeFit(code.length + 2, width * 0.96, 18, 0.7, {
    fontScale: PixelRatio.getFontScale(),
    longest: longestSegment(code) + 2,
  });
  const style = {
    writingDirection: 'ltr' as const,
    textAlign: 'left' as const,
    fontSize: fit.fontSize,
    lineHeight: Math.round(fit.fontSize * 1.45),
  };
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width ? (
        <Txt v="codeLg" selectable accessibilityLabel={`${label}: ${code}`} style={style}>
          <Txt v="codeLg" color={prompt} style={style}>
            {'$\u00a0'}
          </Txt>
          {fit.wrap ? breakAfterDollar(code) : code}
        </Txt>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ auto-extend */

/**
 * Nonstop auto-extend from credit (opt-in, OFF by default): a switch, the length of one
 * extension, its price, when it runs (about 6 h before the plan ends) and calm copy when it is
 * paused, with "Top up" for short credit. Turning it on needs a recent sign-in.
 */
function AutoExtendCard({
  order,
  onChange,
}: {
  order: GhostOrder;
  onChange: (o: GhostOrder) => void;
}) {
  const { t, locale } = useI18n();
  const nav = useNav();
  const A = useAccent();
  const plans = usePlans();
  const ae = order.autoExtend!;
  const view = autoExtendView(ae, Date.now());
  const [days, setDays] = useState<number | null>(view.days);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ns = plans.data?.destinations.find((d) => d.id === order.destination.id)?.nonstop;
  const priceOf = (d: number | null) =>
    d === null
      ? null
      : d === ae.days && ae.priceCents !== null
        ? ae.priceCents
        : (ns?.plans.find((p) => p.days === d)?.prices.EUR ?? null);
  const price = priceOf(days);
  const on = view.mode === 'on';
  const limits = creditLimits(plans.data?.credit);
  const pendingKey = `autoExtend:${order.id}`;

  const save = async (next: boolean, d = days) => {
    setBusy(true);
    setMsg(null);
    try {
      const o = await api.autoExtend({
        params: { id: order.id },
        body: next ? { on: true, days: d ?? undefined } : { on: false },
      });
      onChange(o);
    } catch (e) {
      if (isReauthRequired(e)) {
        // Back from the re-auth screen, the same choice is sent again (see the effect below).
        pendingAction.set(pendingKey, { on: next, days: d });
        nav.push({ name: 'reauth', next: 'return' });
        return;
      }
      const offered = notOfferedDays(e);
      const code = asApiError(e)?.code;
      const reason = reasonOf(e);
      const pause =
        code === 'topup_not_supported'
          ? 'topup_not_supported'
          : code === 'plan_unavailable'
            ? 'plan_unavailable'
            : reason === 'esim_not_eligible' || reason === 'not_nonstop'
              ? 'esim_not_eligible'
              : null;
      setMsg(
        offered
          ? t('nonstop.notOffered', { days: offered.join(', ') })
          : pause
            ? t(`autoExtend.paused.${pause}`)
            : t(errorKey(e)),
      );
    } finally {
      setBusy(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the screen shows again
  useEffect(() => {
    const p = pendingAction.take<{ on: boolean; days: number | null }>(pendingKey);
    if (!p) return;
    setDays(p.payload.days);
    if (p.confirmed) void save(p.payload.on, p.payload.days);
  }, []);

  return (
    <Hud style={{ gap: S.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <Icon name="refresh" size={20} color={on ? A.accent : C.muted} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt color={C.fg} numberOfLines={2}>
            {t('autoExtend.title')}
            {view.mode === 'paused' ? <PausedBadge /> : null}
          </Txt>
          <Txt v="small" numberOfLines={2}>
            {t('autoExtend.lede')}
          </Txt>
        </View>
        <Switch
          accessibilityLabel={t('autoExtend.title')}
          accessibilityHint={ae.on ? undefined : t('autoExtend.onHint')}
          // The API's setting: still ON while paused (it resumes by itself after a top-up).
          value={ae.on}
          disabled={busy || (!ae.on && !days)}
          onValueChange={(v) => void save(v)}
          trackColor={{ false: C.line2, true: A.deep }}
          thumbColor={ae.on ? A.accent : C.muted}
        />
      </View>
      <Segmented
        label={t('autoExtend.days')}
        value={days === null ? '' : String(days)}
        onChange={(k) => {
          const d = Number(k);
          setDays(d);
          if (on) void save(true, d);
        }}
        options={ae.allowedDays.map((d) => ({ key: String(d), label: dayCount(d, t) }))}
      />
      {price !== null && days !== null ? (
        <Txt v="small" tabular>
          {t('autoExtend.price', { days: dayCount(days, t), price: money(price, 'EUR', locale) })}
        </Txt>
      ) : null}
      {view.mode === 'on' && view.nextAt ? (
        <Txt v="small" color={C.fg} tabular>
          {t('autoExtend.next', { time: dateTime(new Date(view.nextAt).toISOString(), locale) })}
        </Txt>
      ) : null}
      {view.pauseKey ? <Notice small text={t(view.pauseKey)} tone="warn" /> : null}
      {view.topup ? <CreditTopupButton priceCents={price} limits={limits} /> : null}
      {msg ? <Notice small text={msg} tone="warn" /> : null}
      <Txt v="small">{t('autoExtend.never')}</Txt>
    </Hud>
  );
}

/**
 * "Top up" for a paused auto-extend / auto-renew: suggests what covers the next renewal from the
 * current balance, within the balance limit (unpaid top-ups count). When no allowed top-up fits,
 * it says so instead of offering an amount the API would refuse.
 */
function CreditTopupButton({
  priceCents,
  limits,
}: {
  priceCents: number | null;
  limits: CreditLimits;
}) {
  const { t } = useI18n();
  const nav = useNav();
  const credit = useLoad(() => api.credit.get());
  const c = credit.data;
  const lim = c?.limits ? creditLimits(c.limits) : limits;
  const now = c
    ? {
        balanceCents: c.balanceCents,
        pendingCents: c.pendingTopups.reduce((x, p) => x + p.amountCents, 0),
      }
    : undefined;
  const short = priceCents === null ? 0 : now ? shortBy(priceCents, now.balanceCents) : priceCents;
  if (now && topupLimitReached(short, lim, now))
    return <Notice small text={t('credit.limitFull')} tone="warn" />;
  return (
    <Button
      small
      icon="coins"
      label={t('credit.topup.title')}
      onPress={() =>
        nav.push({ name: 'topup', amountCents: suggestTopup(short, lim, now) ?? undefined })
      }
    />
  );
}

/** "Paused" next to a switch that is on but waiting (short credit, cap, …). */
function PausedBadge() {
  const { t } = useI18n();
  return (
    <Txt v="label" color={C.red}>
      {`  ${t('autoExtend.pausedBadge')}`}
    </Txt>
  );
}

/* ------------------------------------------------------------------ auto-renew */

/**
 * Data-plan auto-renew from credit (opt-in, OFF by default): when (data used up / before it
 * expires / whichever first), the price of one renewal, how many of the 3 allowed in 30 days were
 * used, the next check, and calm copy + an action when it paused. Never crypto. Turning it on
 * needs a recent sign-in; the choice is retried after the re-auth screen.
 */
function AutoRenewCard({
  order,
  onChange,
}: {
  order: GhostOrder;
  onChange: (o: GhostOrder) => void;
}) {
  const { t, locale } = useI18n();
  const nav = useNav();
  const A = useAccent();
  const plans = usePlans();
  const ar = order.autoRenew!;
  const view = autoRenewView(ar, Date.now());
  const [mode, setMode] = useState<GhostAutoRenewMode>(ar.mode);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const on = view.mode === 'on';
  const pendingKey = `autoRenew:${order.id}`;
  const limits = creditLimits(plans.data?.credit);

  const save = async (next: boolean, m = mode) => {
    setBusy(true);
    setMsg(null);
    try {
      const o = await api.autoRenew({
        params: { id: order.id },
        body: next ? { on: true, mode: m } : { on: false },
      });
      onChange(o);
    } catch (e) {
      if (isReauthRequired(e)) {
        pendingAction.set(pendingKey, { on: next, mode: m });
        nav.push({ name: 'reauth', next: 'return' });
        return;
      }
      const reason = reasonOf(e);
      setMsg(
        reason === 'esim_not_eligible' || reason === 'not_data_plan'
          ? t('autoRenew.paused.esim_not_eligible')
          : t(errorKey(e)),
      );
    } finally {
      setBusy(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the screen shows again
  useEffect(() => {
    const p = pendingAction.take<{ on: boolean; mode: GhostAutoRenewMode }>(pendingKey);
    if (!p) return;
    setMode(p.payload.mode);
    if (p.confirmed) void save(p.payload.on, p.payload.mode);
  }, []);

  return (
    <Hud style={{ gap: S.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
        <Icon name="refresh" size={20} color={on ? A.accent : C.muted} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt color={C.fg} numberOfLines={2}>
            {t('autoRenew.title')}
            {view.mode === 'paused' ? <PausedBadge /> : null}
          </Txt>
          <Txt v="small" numberOfLines={2}>
            {t('autoRenew.lede')}
          </Txt>
        </View>
        <Switch
          accessibilityLabel={t('autoRenew.title')}
          accessibilityHint={ar.on ? undefined : t('autoExtend.onHint')}
          value={ar.on}
          disabled={busy}
          onValueChange={(v) => void save(v)}
          trackColor={{ false: C.line2, true: A.deep }}
          thumbColor={ar.on ? A.accent : C.muted}
        />
      </View>
      <Segmented
        label={t('autoRenew.when')}
        value={mode}
        onChange={(m) => {
          setMode(m);
          if (on) void save(true, m);
        }}
        options={RENEW_MODES.map((m) => ({ key: m, label: t(`autoRenew.mode.${m}`) }))}
      />
      {ar.priceCents !== null ? (
        <Txt v="small" tabular>
          {t('autoRenew.price', {
            plan: planText(order.plan, locale, t),
            price: money(ar.priceCents, 'EUR', locale),
          })}
        </Txt>
      ) : null}
      <Txt v="small" tabular>
        {t('autoRenew.count', { count: view.count, max: view.max, days: view.windowDays })}
      </Txt>
      {view.mode === 'on' ? (
        <Txt v="small" color={C.fg} tabular>
          {view.nextAt
            ? t('autoRenew.next', { time: dateTime(new Date(view.nextAt).toISOString(), locale) })
            : t(mode === 'data' ? 'autoRenew.onData' : 'autoRenew.onExpiry')}
        </Txt>
      ) : null}
      {view.pauseKey ? (
        <Notice
          small
          text={t(view.pauseKey, { max: view.max, days: view.windowDays })}
          tone="warn"
        />
      ) : null}
      {view.action === 'topup' ? (
        <CreditTopupButton priceCents={ar.priceCents} limits={limits} />
      ) : view.action === 'turnOnAgain' ? (
        <Button
          small
          icon="refresh"
          label={t('autoRenew.turnOnAgain')}
          busy={busy}
          onPress={() => void save(true)}
        />
      ) : view.action === 'newPlan' ? (
        <Button
          small
          icon="world"
          label={t('autoRenew.newPlan')}
          onPress={() => nav.push({ name: 'destination', id: order.destination.id })}
        />
      ) : null}
      {msg ? <Notice small text={msg} tone="warn" /> : null}
      <Txt v="small">{t('autoRenew.never')}</Txt>
    </Hud>
  );
}

/** One cell of the two-column stats row. */
function Stat({
  label,
  icon,
  children,
}: {
  label: string;
  icon: IconName;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.stat}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.xs }}>
        <Icon name={icon} size={14} color={C.dim} />
        <Label style={{ flexShrink: 1 }}>{label}</Label>
      </View>
      {children}
    </View>
  );
}

/* ------------------------------------------------------------------ refund address */

function RefundForm({ order, onSaved }: { order: GhostOrder; onSaved: (o: GhostOrder) => void }) {
  const { t } = useI18n();
  const nav = useNav();
  const plans = usePlans();
  const [value, setValue] = useState(order.refund?.address ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const asset = plans.data?.assets.find((a) => a.id === (order.invoice?.asset ?? order.asset));
  const symbol = asset?.symbol ?? (order.asset ?? '').split('-')[0]!.toUpperCase();
  const network = asset?.networkName ?? order.invoice?.network ?? '';
  const trimmed = value.trim();
  const lengthOk = trimmed.length >= 20 && trimmed.length <= 120;
  // Format / checksum of the order's network (a hint: the API has the final word).
  const problem = lengthOk ? addressProblem(order.invoice?.network ?? '', trimmed) : null;
  const valid = lengthOk && problem === null;
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const o = await api.refundAddress({ params: { id: order.id }, body: { address: trimmed } });
      onSaved(o);
      setMsg({ text: t('refund.saved'), tone: 'ok' });
    } catch (e) {
      // Needs a sign-in from the last 10 minutes: confirm with the phrase, then save again.
      if (isReauthRequired(e)) {
        setMsg({ text: t('refund.reauth'), tone: 'warn' });
        nav.push({ name: 'reauth', next: 'return' });
        return;
      }
      setMsg({ text: t(refundAddressErrorKey(e)), tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Hud>
      <Txt v="label">{t('refund.title')}</Txt>
      <Txt>{t('refund.lede', { symbol, network })}</Txt>
      {order.refund?.address ? (
        <Term label={t('refund.current')} value={order.refund.address} />
      ) : null}
      <Field
        label={t('refund.label', { symbol })}
        value={value}
        onChangeText={setValue}
        keyboardType="visible-password"
        maxLength={120}
        error={
          !trimmed
            ? null
            : !lengthOk
              ? t('refund.invalid')
              : problem === 'checksum'
                ? t('refund.checksum', { network })
                : problem
                  ? t('refund.format', { symbol, network })
                  : null
        }
        style={{ writingDirection: 'ltr' }}
      />
      <Button label={t('refund.save')} disabled={!valid} busy={busy} onPress={save} />
      {msg ? <Notice text={msg.text} tone={msg.tone} /> : null}
    </Hud>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    paddingTop: S.sm,
    borderTopWidth: 1,
    borderTopColor: C.line,
  },
  code: {
    gap: S.xs,
    padding: S.md,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.term,
  },
  stat: {
    flex: 1,
    gap: S.xs,
    padding: S.md,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
  },
});
