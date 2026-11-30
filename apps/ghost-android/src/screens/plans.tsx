/** Plans (Global, regions, Nonstop, countries + search), one destination's plans, and checkout. */
import { countryNamesVersion, subscribeCountryNames } from '@ghostbee/i18n/names';
import type { GhostDestination, GhostPlansResponse } from '@ghostbee/shared/ghost';

type CryptoAsset = GhostPlansResponse['assets'][number];

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  belowMinimum,
  creditLimits,
  insufficientCredit,
  shortBy,
  suggestTopup,
  topupLimitReached,
} from '../lib/credit';
import {
  destinationLabel,
  type FeaturedGroups,
  isGlobal,
  type KindFilter,
  type Listed,
  listDestinations,
  sectionDestinations,
} from '../lib/destinations';
import { asApiError, errorKey, isBusy, isUnauthorized, reasonOf } from '../lib/errors';
import { dataAmount, days, keepUnits, money } from '../lib/format';
import { legalUrl } from '../lib/links';
import {
  defaultNonstopDays,
  fairUseText,
  nonstopDays,
  nonstopFromPerDay,
  nonstopPlanFor,
  notOfferedDays,
} from '../lib/nonstop';
import { planText } from '../lib/plan-label';
import { api } from '../platform/api';
import { useAccent } from '../state/accent';
import { isPowAbort, useLoad, usePow } from '../state/hooks';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { usePlans } from '../state/plans';
import { useSession } from '../state/session';
import { CoinMark, Icon } from '../ui/icons';
import {
  Brackets,
  Button,
  Check,
  Chip,
  Hud,
  Label,
  Loading,
  Notice,
  PowProgress,
  RowLink,
  Screen,
  SearchField,
  SectionHead,
  Segmented,
  Txt,
} from '../ui/kit';
import { openUrl } from '../ui/open';
import { C, S, TOUCH } from '../ui/theme';
import { PhraseReminder } from './phrase-check';

/** Localised destination names (re-renders when a country-name table is registered). */
export function useDestinationLabel() {
  const { locale, t } = useI18n();
  const version = useSyncExternalStore(subscribeCountryNames, countryNamesVersion);
  const regions = useMemo(
    () => t('regions', { returnObjects: true, defaultValue: {} }) as Record<string, string>,
    [t],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` invalidates the cached names
  return useCallback(
    (d: Pick<GhostDestination, 'id' | 'kind' | 'name'>) => destinationLabel(d, locale, regions),
    [locale, regions, version],
  );
}

/* ------------------------------------------------------------------ plans tab */

/**
 * Plans: search + All / Countries / Regions. Browsing (no search, "All") shows the owner's order
 * (2026-11-29): Global as the hero card, the regional packages in a row, Nonstop, then the
 * countries under their own header. A search or a filter shows one flat list.
 */
export function PlansTab() {
  const { t, locale, intl } = useI18n();
  const num = (n: number) => new Intl.NumberFormat(intl).format(n);
  const nav = useNav();
  const plans = usePlans();
  const label = useDestinationLabel();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const browsing = !query.trim() && kind === 'all';
  const all = plans.data?.destinations ?? [];
  // `featured` arrives with the credit + Nonstop contract; read loosely until then.
  const featured = (plans.data as { featured?: FeaturedGroups } | null)?.featured;
  const sections = useMemo(() => sectionDestinations(all, label, featured), [all, label, featured]);
  const list = useMemo(
    () => (browsing ? sections.countries : listDestinations(all, { query, kind, label })),
    [browsing, sections, all, query, kind, label],
  );
  const from = (cents: number) => t('plans.from', { price: money(cents, 'EUR', locale) });
  const open = (id: string) => nav.push({ name: 'destination', id });

  const header = (
    <View style={{ gap: S.md, paddingBottom: S.sm }}>
      <PhraseReminder />
      <SearchField label={t('plans.search')} value={query} onChangeText={setQuery} />
      <Segmented
        label={t('plans.filter.label')}
        value={kind}
        onChange={setKind}
        options={[
          { key: 'all', label: t('plans.filter.all') },
          { key: 'country', label: t('plans.filter.country'), icon: 'mapPin' },
          { key: 'region', label: t('plans.filter.region'), icon: 'map' },
        ]}
      />
      {plans.data && !plans.data.assets.length ? (
        <Notice small text={t('plans.cryptoOff')} tone="warn" />
      ) : null}
      {browsing ? (
        <>
          {sections.global.map((x, i) =>
            i === 0 ? (
              <GlobalHero key={x.d.id} item={x} from={from(x.fromCents)} onPress={open} />
            ) : (
              <RowLink
                key={x.d.id}
                dense
                icon="world"
                title={x.label}
                label={`${x.label}, ${from(x.fromCents)}`}
                trailing={<Price text={from(x.fromCents)} />}
                onPress={() => open(x.d.id)}
              />
            ),
          )}
          {sections.regions.length ? (
            <View style={{ gap: S.sm }}>
              <SectionHead
                label={t('plans.filter.region')}
                icon="map"
                trailing={num(sections.regions.length)}
              />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: S.sm }}
              >
                {sections.regions.map((x) => (
                  <RegionCard
                    key={x.d.id}
                    item={x}
                    from={from(x.fromCents)}
                    onPress={() => open(x.d.id)}
                  />
                ))}
              </ScrollView>
            </View>
          ) : null}
          <NonstopSection
            items={sections.nonstop}
            onPress={(id) => nav.push({ name: 'nonstop', id })}
          />
          <View style={{ paddingTop: S.sm }}>
            <SectionHead
              label={t('plans.filter.country')}
              icon="mapPin"
              trailing={num(list.length)}
            />
          </View>
        </>
      ) : (
        <Txt v="small" accessibilityLiveRegion="polite">
          {t('plans.count', { count: list.length })}
        </Txt>
      )}
    </View>
  );

  return (
    <Screen title={t('plans.title')} scroll={false}>
      {plans.loading && !plans.data ? (
        <Loading />
      ) : plans.error && !plans.data ? (
        <View style={{ gap: S.md }}>
          <Notice text={`${t('plans.error')} ${t(errorKey(plans.error))}`} tone="warn" />
          <Button label={t('common.retry')} icon="refresh" onPress={plans.reload} />
        </View>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(x) => x.d.id}
          ListHeaderComponent={header}
          ListEmptyComponent={<Txt>{t('plans.empty')}</Txt>}
          ListFooterComponent={
            <Txt v="small" style={{ paddingTop: S.lg }}>
              {t('plans.priceNote')}
            </Txt>
          }
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: S.xl }}
          renderItem={({ item }) => {
            const f = from(item.fromCents);
            const region = item.d.kind === 'region';
            return (
              <RowLink
                dense
                icon={region ? (isGlobal(item.d) ? 'world' : 'map') : undefined}
                title={item.label}
                label={region ? `${item.label}, ${t('plans.region')}, ${f}` : `${item.label}, ${f}`}
                trailing={<Price text={f} />}
                onPress={() => open(item.d.id)}
              />
            );
          }}
        />
      )}
    </Screen>
  );
}

/** "from €5.90", right-aligned, tabular. */
function Price({ text }: { text: string }) {
  return (
    <Txt v="small" color={C.fg} tabular numberOfLines={1}>
      {text}
    </Txt>
  );
}

function GlobalHero({
  item,
  from,
  onPress,
}: {
  item: Listed;
  from: string;
  onPress: (id: string) => void;
}) {
  const A = useAccent();
  const { t } = useI18n();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.label}, ${t('plans.global.lede')}, ${from}`}
      onPress={() => onPress(item.d.id)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.hero,
        { borderTopColor: A.accent },
        pressed && { backgroundColor: C.panel2 },
      ]}
    >
      <Brackets color={focused ? A.accent : C.muted} width={focused ? 2 : 1} />
      <View style={styles.heroIcon}>
        <Icon name="world" size={30} color={A.accent} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="h2" numberOfLines={1}>
          {item.label}
        </Txt>
        <Txt v="small" numberOfLines={2}>
          {t('plans.global.lede')}
        </Txt>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Txt v="h2" tabular numberOfLines={1}>
          {from}
        </Txt>
        <Icon name="chevronRight" size={20} color={C.muted} />
      </View>
    </Pressable>
  );
}

function RegionCard({ item, from, onPress }: { item: Listed; from: string; onPress: () => void }) {
  const A = useAccent();
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.label}, ${from}`}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [styles.region, pressed && { backgroundColor: C.panel2 }]}
    >
      {focused ? <Brackets color={A.accent} width={2} size={12} inset={-2} /> : null}
      <Icon name="map" size={18} color={C.muted} />
      <Txt color={C.fg} numberOfLines={2} wrap style={{ flexGrow: 1 }}>
        {item.label}
      </Txt>
      <Price text={from} />
    </Pressable>
  );
}

/**
 * Nonstop: daily data at full speed, then a slower speed for the rest of the day, so the data
 * never runs out. The card says what it is; below it the destinations selling it ("from €x a
 * day"). Without any (the API sells none yet) the card says "Coming soon".
 */
function NonstopSection({ items, onPress }: { items: Listed[]; onPress: (id: string) => void }) {
  const { t, locale } = useI18n();
  return (
    <View style={{ gap: S.xs }}>
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={`${t('plans.nonstop.title')}, ${t('plans.nonstop.lede')}${items.length ? '' : `, ${t('plans.nonstop.soon')}`}`}
        style={styles.nonstop}
      >
        <View style={styles.heroIcon}>
          <Icon name="infinity" size={30} color={C.fg} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm, flexWrap: 'wrap' }}>
            <Txt v="h2" numberOfLines={1}>
              {t('plans.nonstop.title')}
            </Txt>
            {items.length ? null : <Chip label={t('plans.nonstop.soon')} icon="clock" />}
          </View>
          <Txt v="small" numberOfLines={3}>
            {t('plans.nonstop.lede')}
          </Txt>
        </View>
      </View>
      {items.map((x) => {
        const n = x.d.nonstop!;
        const from = t('nonstop.fromPerDay', { price: money(nonstopFromPerDay(n), 'EUR', locale) });
        const daily = t('nonstop.daily', { daily: dataAmount(n.dailyMb, locale, t) });
        return (
          <RowLink
            key={x.d.id}
            dense
            icon="infinity"
            title={x.label}
            subtitle={daily}
            label={`${x.label}, ${t('plans.nonstop.title')}, ${daily}, ${from}`}
            trailing={<Price text={from} />}
            onPress={() => onPress(x.d.id)}
          />
        );
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ Nonstop destination */

/**
 * One destination's Nonstop: the days (only the lengths on offer), price a day and total, and
 * the fair-use line from the API's numbers (dailyMb, throttleKbps), then checkout with `days`.
 */
export function NonstopScreen({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const nav = useNav();
  const plans = usePlans();
  const label = useDestinationLabel();
  const d = plans.data?.destinations.find((x) => x.id === id);
  const n = d?.nonstop ?? null;
  const [chosen, setChosen] = useState<number | null>(null);
  if (!d || !n) {
    return (
      <Screen title={t('plans.nonstop.title')}>
        {plans.loading ? <Loading /> : <Notice text={t('checkout.unavailable')} tone="warn" />}
      </Screen>
    );
  }
  const day = chosen ?? defaultNonstopDays(n);
  const plan = nonstopPlanFor(n, day)!;
  const eur = (c: number) => money(c, 'EUR', locale);
  const perDay = t('nonstop.perDay', { price: eur(plan.perDayPrices.EUR) });
  return (
    <Screen
      title={label(d)}
      footer={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
          <View accessible accessibilityLabel={`${t('checkout.total')}: ${eur(plan.prices.EUR)}`}>
            <Label>{t('checkout.total')}</Label>
            <Label v="h2" tabular color={C.fg}>
              {eur(plan.prices.EUR)}
            </Label>
          </View>
          <View style={{ flex: 1 }}>
            <Button
              kind="eye"
              label={t('common.continue')}
              onPress={() =>
                nav.push({
                  name: 'checkout',
                  destinationId: d.id,
                  planId: plan.id,
                  days: plan.days,
                })
              }
            />
          </View>
        </View>
      }
    >
      <Hud eye style={{ gap: S.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
          <Icon name="infinity" size={28} color={C.fg} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="h2" numberOfLines={1}>
              {t('plans.nonstop.title')}
            </Txt>
            <Txt color={C.fg} numberOfLines={2}>
              {t('nonstop.daily', { daily: dataAmount(n.dailyMb, locale, t) })}
            </Txt>
          </View>
        </View>
        <Txt v="small">{fairUseText(n, locale, t)}</Txt>
        <Txt v="small">{t('nonstop.personal')}</Txt>
      </Hud>

      <View style={{ gap: S.sm }}>
        <SectionHead label={t('nonstop.days')} icon="clock" />
        <Segmented
          label={t('nonstop.days')}
          value={String(day)}
          onChange={(k) => setChosen(Number(k))}
          options={nonstopDays(n).map((x) => ({ key: String(x), label: days(x, t) }))}
        />
      </View>

      <View
        accessible
        accessibilityLabel={`${days(plan.days, t)}, ${perDay}, ${t('checkout.total')} ${eur(plan.prices.EUR)}`}
        style={styles.nsSummary}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Txt color={C.fg} numberOfLines={1}>
            {planText(plan, locale, t)}
          </Txt>
          <Txt v="small" tabular numberOfLines={1}>
            {`${perDay} · ${t('plans.usd', { price: money(plan.prices.USD, 'USD', locale) })}`}
          </Txt>
        </View>
        <Txt v="title" tabular numberOfLines={1}>
          {eur(plan.prices.EUR)}
        </Txt>
      </View>
      <Txt v="small">{t('nonstop.extendNote')}</Txt>
      {d.plans.length ? (
        <Button
          small
          kind="link"
          label={t('nonstop.dataPlans')}
          onPress={() => nav.replace({ name: 'destination', id: d.id })}
        />
      ) : null}
    </Screen>
  );
}

/* ------------------------------------------------------------------ destination */

export function DestinationScreen({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const nav = useNav();
  const plans = usePlans();
  const label = useDestinationLabel();
  const d = plans.data?.destinations.find((x) => x.id === id);
  if (!d) {
    return (
      <Screen title={t('plans.title')}>
        {plans.loading ? <Loading /> : <Notice text={t('checkout.unavailable')} tone="warn" />}
      </Screen>
    );
  }
  return (
    <Screen title={label(d)}>
      {d.nonstop ? (
        <RowLink
          icon="infinity"
          title={t('plans.nonstop.title')}
          subtitle={t('nonstop.daily', { daily: dataAmount(d.nonstop.dailyMb, locale, t) })}
          label={`${t('plans.nonstop.title')}, ${t('nonstop.fromPerDay', { price: money(nonstopFromPerDay(d.nonstop), 'EUR', locale) })}`}
          trailing={
            <Price
              text={t('nonstop.fromPerDay', {
                price: money(nonstopFromPerDay(d.nonstop), 'EUR', locale),
              })}
            />
          }
          onPress={() => nav.push({ name: 'nonstop', id: d.id })}
        />
      ) : null}
      <SectionHead
        label={t('plans.choose')}
        trailing={t('plans.planCount', { count: d.plans.length })}
      />
      <View>
        {d.plans.map((p) => {
          const pl = planText(p, locale, t);
          const eur = money(p.prices.EUR, 'EUR', locale);
          const usd = t('plans.usd', { price: money(p.prices.USD, 'USD', locale) });
          return (
            <RowLink
              key={p.id}
              title={pl}
              label={`${pl}, ${eur}, ${usd}`}
              trailing={
                <View style={{ alignItems: 'flex-end' }}>
                  <Txt v="h2" tabular color={C.fg} numberOfLines={1}>
                    {eur}
                  </Txt>
                  <Txt v="small" tabular numberOfLines={1}>
                    {usd}
                  </Txt>
                </View>
              }
              onPress={() => nav.push({ name: 'checkout', destinationId: d.id, planId: p.id })}
            />
          );
        })}
      </View>
      <Txt v="small">{t('plans.priceNote')}</Txt>
    </Screen>
  );
}

/* ------------------------------------------------------------------ checkout */

export function CheckoutScreen({
  destinationId,
  planId,
  days: nonstopDaysChosen,
}: {
  destinationId: string;
  planId: string;
  /** Nonstop length (planId is then one of the destination's Nonstop plans). */
  days?: number;
}) {
  const { t, locale } = useI18n();
  const nav = useNav();
  const { forget } = useSession();
  const plans = usePlans();
  const credit = useLoad(() => api.credit.get());
  const label = useDestinationLabel();
  const pow = usePow();
  const d = plans.data?.destinations.find((x) => x.id === destinationId);
  const daily =
    nonstopDaysChosen !== undefined && d?.nonstop
      ? (nonstopPlanFor(d.nonstop, nonstopDaysChosen) ??
        d.nonstop.plans.find((p) => p.id === planId) ??
        null)
      : null;
  const data = daily ? null : (d?.plans.find((p) => p.id === planId) ?? null);
  const plan = daily ?? data;
  const assets = plans.data?.assets ?? [];
  const [asset, setAsset] = useState<CryptoAsset['id'] | null>(null);
  const [payWith, setPayWith] = useState<'crypto' | 'credit' | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shortFromApi, setShortFromApi] = useState<number | null>(null);

  if (!d || !plan || !plans.data) {
    return (
      <Screen title={t('checkout.title')}>
        {plans.loading ? <Loading /> : <Notice text={t('checkout.unavailable')} tone="warn" />}
      </Screen>
    );
  }
  const totalCents = plan.prices.EUR;
  const balance = credit.data?.balanceCents ?? null;
  // Credit first when it covers the order; otherwise crypto (the customer can still switch).
  const pay = payWith ?? (balance !== null && balance >= totalCents ? 'credit' : 'crypto');
  const short = shortFromApi ?? (balance !== null ? shortBy(totalCents, balance) : 0);
  const limits = creditLimits(credit.data?.limits ?? plans.data.credit);
  const now = credit.data
    ? {
        balanceCents: credit.data.balanceCents,
        pendingCents: credit.data.pendingTopups.reduce((x, p) => x + p.amountCents, 0),
      }
    : undefined;
  const suggestion = suggestTopup(short, limits, now);
  const limitReached = now !== undefined && topupLimitReached(short, limits, now);
  const usable = (a: CryptoAsset) =>
    a.enabled && (a.minOrderEurCents === 0 || totalCents >= a.minOrderEurCents);

  const create = async () => {
    if (pay === 'crypto' && !asset) return;
    if (!agree) return setError(t('checkout.agreeRequired'));
    setBusy(true);
    setError(null);
    try {
      const solved = await pow.solve('checkout');
      const order = await api.checkout({
        body: {
          destinationId,
          planId: plan.id,
          ...(daily ? { days: daily.days } : {}),
          payWith: pay,
          ...(pay === 'crypto' && asset ? { asset } : {}),
          pow: solved,
        },
      });
      nav.replace({ name: 'order', id: order.id, initial: order });
    } catch (e) {
      if (isPowAbort(e)) return;
      if (isUnauthorized(e)) {
        await forget();
        return;
      }
      const a = asApiError(e);
      const reason = reasonOf(e);
      const ic = insufficientCredit(e);
      const offered = notOfferedDays(e);
      const low = belowMinimum(e);
      if (ic) {
        setShortFromApi(ic.shortCents);
        void credit.reload();
      }
      setError(
        low
          ? t('checkout.belowMinimumCoin', {
              symbol: assets.find((x) => x.id === (low.asset ?? asset))?.symbol ?? '',
              price: money(low.minOrderEurCents, 'EUR', locale),
            })
          : ic
            ? t('checkout.creditShort', { short: money(ic.shortCents, 'EUR', locale) })
            : offered
              ? t('nonstop.notOffered', { days: offered.join(', ') })
              : reason === 'daily_supplier_pending'
                ? t('nonstop.pending')
                : isBusy(e)
                  ? t('checkout.busy')
                  : reason === 'too_many_open_orders'
                    ? t('checkout.tooMany')
                    : a?.code === 'crypto_unavailable' || reason === 'below_minimum'
                      ? t('checkout.cryptoUnavailable')
                      : a?.code === 'plan_unavailable' || a?.code === 'destination_unavailable'
                        ? t('checkout.unavailable')
                        : t(errorKey(e)),
      );
    } finally {
      setBusy(false);
    }
  };

  const total = money(totalCents, 'EUR', locale);
  const name = label(d);
  const pl = planText(plan, locale, t);
  const byCredit = pay === 'credit';
  const canPay = byCredit ? short === 0 && balance !== null : Boolean(asset);
  return (
    <Screen
      title={t('checkout.title')}
      footer={
        <>
          <PowProgress pow={pow} />
          {error ? <Notice small text={error} tone="warn" /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
            <View
              accessible
              accessibilityLabel={`${t('checkout.total')}: ${total}`}
              style={{ flexShrink: 1 }}
            >
              <Label>{t('checkout.total')}</Label>
              <Label v="h2" tabular color={C.fg}>
                {total}
              </Label>
            </View>
            <View style={{ flex: 1 }}>
              <Button
                kind="eye"
                icon={byCredit ? 'wallet' : undefined}
                label={
                  byCredit ? t('checkout.payFromCredit', { amount: total }) : t('checkout.create')
                }
                hint={
                  byCredit && short > 0
                    ? t('checkout.creditShort', { short: money(short, 'EUR', locale) })
                    : !byCredit && !asset
                      ? t('checkout.pickAsset')
                      : !agree
                        ? t('checkout.agreeRequired')
                        : undefined
                }
                disabled={!canPay || !agree}
                busy={busy}
                onPress={create}
              />
            </View>
          </View>
        </>
      }
    >
      <Segmented
        label={t('checkout.payWith')}
        value={pay}
        onChange={(k) => {
          setPayWith(k);
          setShortFromApi(null);
          setError(null);
        }}
        options={[
          {
            key: 'credit',
            icon: 'wallet',
            label: t('checkout.payCredit', {
              balance: balance === null ? '…' : money(balance, 'EUR', locale),
            }),
          },
          { key: 'crypto', icon: 'coins', label: t('checkout.payCrypto') },
        ]}
      />

      <Hud eye style={{ gap: S.sm }}>
        <View
          accessible
          accessibilityLabel={`${t('checkout.summary')}: ${name}, ${pl}, ${t('checkout.total')} ${total}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Txt v="h2" numberOfLines={2}>
              {name}
            </Txt>
            <Txt color={C.fg} numberOfLines={1}>
              {pl}
            </Txt>
          </View>
          <Txt v="title" tabular numberOfLines={1}>
            {total}
          </Txt>
        </View>
        <Txt v="small">
          {byCredit
            ? t('checkout.creditNote')
            : keepUnits(
                t('checkout.totalNote', {
                  pct: plans.data.markupPct,
                  minutes: plans.data.quoteMinutes,
                }),
              )}
        </Txt>
      </Hud>

      {byCredit ? (
        <CreditPay
          balance={balance}
          totalCents={totalCents}
          short={short}
          suggestion={suggestion}
          limitReached={limitReached}
          onTopup={(a) => nav.push({ name: 'topup', amountCents: a })}
        />
      ) : (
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
                  selected={asset === a.id}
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
          {/* The API allows any asset above its per-asset minimum (Admin › Crypto); Bitcoin
              network fees can still outweigh a small order. */}
          {asset === 'btc-bitcoin' && totalCents < 1000 ? (
            <Notice small text={t('checkout.btcFee')} />
          ) : null}
        </View>
      )}

      <View style={{ gap: S.xs }}>
        {/* The consent AND the acknowledgement of losing the 14-day right are both in the ticked
            text (Consumer Contracts Regulations 2013 reg. 36/37); the expander only explains. */}
        <Check
          small
          checked={agree}
          onChange={setAgree}
          label={t('checkout.agreeShort')}
          hint={t('checkout.right.body')}
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: S.lg }}>
          <Button
            small
            kind="link"
            label={t('checkout.terms')}
            hint={t('common.externalLink')}
            onPress={() => openUrl(legalUrl(locale, 'terms'))}
          />
          <Button
            small
            kind="link"
            label={t('checkout.refund')}
            hint={t('common.externalLink')}
            onPress={() => openUrl(legalUrl(locale, 'refund'))}
          />
          <RightInfo />
        </View>
      </View>
    </Screen>
  );
}

/** Paying from credit: the balance, what is left after, or "€y short — Top up €z". */
function CreditPay({
  balance,
  totalCents,
  short,
  suggestion,
  limitReached,
  onTopup,
}: {
  balance: number | null;
  totalCents: number;
  short: number;
  suggestion: number | null;
  /** No allowed top-up covers the shortfall (balance limit). */
  limitReached: boolean;
  onTopup: (amountCents: number) => void;
}) {
  const { t, locale } = useI18n();
  const eur = (c: number) => money(c, 'EUR', locale);
  if (balance === null) return <Loading />;
  if (short > 0)
    return (
      <View style={styles.creditShort} accessibilityLiveRegion="polite">
        <Icon name="wallet" size={20} color={C.red} />
        <Txt color={C.fg} style={{ flex: 1 }}>
          {t('checkout.creditShort', { short: eur(short) })}
        </Txt>
        {suggestion ? (
          <Button
            small
            icon="coins"
            label={t('checkout.topupAction', { amount: eur(suggestion) })}
            onPress={() => onTopup(suggestion)}
          />
        ) : limitReached ? (
          <Txt v="small">{t('credit.limitFull')}</Txt>
        ) : null}
      </View>
    );
  return (
    <Txt v="small" tabular>
      {t('checkout.creditAfter', { left: eur(balance - totalCents) })}
    </Txt>
  );
}

/** "14-day right" (i): the statutory cancellation right and why it ends at installation. */
function RightInfo() {
  const A = useAccent();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={t('checkout.right.title')}
        onPress={() => setOpen((o) => !o)}
        style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: S.xs }}
      >
        <Icon name="info" size={18} color={A.accent} />
        <Label v="small" color={A.accent} style={{ textDecorationLine: 'underline' }}>
          {t('checkout.right.title')}
        </Label>
      </Pressable>
      {open ? (
        <View style={{ width: '100%' }}>
          <Notice small text={t('checkout.right.body')} />
        </View>
      ) : null}
    </>
  );
}

/**
 * One coin + network in the checkout grid (role radio): token mark with the network badge, the
 * symbol and the network on one line each. Half the row wide; long network names shrink.
 */
export function CoinChip({
  asset: a,
  selected,
  disabled,
  detail,
  onPress,
}: {
  asset: CryptoAsset;
  selected: boolean;
  disabled: boolean;
  detail?: string;
  onPress: () => void;
}) {
  const A = useAccent();
  const [focused, setFocused] = useState(false);
  const label = `${a.symbol} · ${a.networkName}`;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.coin,
        selected && { borderColor: A.accent, backgroundColor: C.panel2 },
        pressed && !selected && { borderColor: C.fg },
        disabled && { opacity: 0.5 },
      ]}
    >
      {selected || focused ? (
        <Brackets color={A.accent} width={focused ? 2 : 1} size={10} inset={focused ? 4 : 0} />
      ) : null}
      <CoinMark
        symbol={a.symbol}
        network={a.network}
        size={24}
        color={selected ? A.accent : C.fg}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Label v="codeLg" color={C.fg} style={{ fontSize: 16, lineHeight: 22 }}>
          {a.symbol}
        </Label>
        <Label v="small" color={disabled ? C.dim : C.muted}>
          {detail ?? a.networkName}
        </Label>
      </View>
      {selected ? <Icon name="check" size={18} color={A.accent} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    padding: S.md,
    minHeight: 88,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line2,
    borderTopWidth: 2,
    borderTopColor: C.red,
  },
  heroIcon: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.term,
  },
  region: {
    width: 140,
    minHeight: 96,
    padding: S.md,
    gap: S.xs,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line,
  },
  nsSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    padding: S.md,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line2,
  },
  creditShort: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: S.sm,
    padding: S.md,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line2,
    borderStartWidth: 3,
    borderStartColor: C.red,
  },
  nonstop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    padding: S.md,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line,
    borderStyle: 'dashed',
  },
  coin: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    paddingHorizontal: S.md,
    paddingVertical: S.sm,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line,
  },
});
