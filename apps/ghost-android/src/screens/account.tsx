/**
 * Account: handle, sessions (sign out here / everywhere), passkeys (list, add, remove), new
 * recovery phrase (needs the current one), delete account (needs a sign-in ≤ 10 min old: the
 * re-auth screen signs in again with the phrase and ends the old session). Settings: language,
 * live wallpapers (screens/wallpapers.tsx), about (with Check for updates), privacy summary.
 */

import { TABLER_LICENSE } from '@ghostbee/icons/tabler';
import type { GhostSessionInfo } from '@ghostbee/shared/ghost';
import { useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { generateGhostPhrase } from '../crypto/bip39';
import { phraseProofFor } from '../crypto/ghost-proto';
import { APP_VERSION, SIGNING_CERT_SHA256, SOURCE_URL, SUPPORT_EMAIL } from '../lib/config';
import { asApiError, errorKey, isReauthRequired, passkeyErrorKey, reasonOf } from '../lib/errors';
import { dateOnly, money } from '../lib/format';
import { APP_LOCALES, ltr, nativeNameOf } from '../lib/i18n-core';
import { privacyGuideUrl } from '../lib/links';
import { isPasskeyCancel } from '../lib/passkey-json';
import { api } from '../platform/api';
import { addPasskey, passkeysSupported } from '../platform/passkeys';
import { randomBytes } from '../platform/random';
import { useSecureScreen } from '../platform/secure';
import { useAccent } from '../state/accent';
import { isPowAbort, useLoad, usePow } from '../state/hooks';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { pendingAction } from '../state/pending';
import { phraseCheckStore } from '../state/phrase-check';
import { useSession } from '../state/session';
import { useUpdate } from '../state/update';
import { Icon } from '../ui/icons';
import {
  Button,
  Check,
  Expander,
  Field,
  Hud,
  Loading,
  Notice,
  PowProgress,
  Screen,
  SectionHead,
  Segmented,
  Term,
  Txt,
} from '../ui/kit';
import { openUrl } from '../ui/open';
import { C, S } from '../ui/theme';
import { CreditCard } from './credit';
import { ConfirmWords, PhraseField, PhraseGrid, usePhraseInput } from './onboarding';
import { PhraseReminder } from './phrase-check';

function confirm(title: string, message: string, ok: string, cancel: string): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(
      title,
      message,
      [
        { text: cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: ok, style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

/* ------------------------------------------------------------------ account */

export function AccountTab() {
  const A = useAccent();
  const { t, locale } = useI18n();
  const nav = useNav();
  const { forget } = useSession();
  const info = useLoad(() => api.session());
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const s: GhostSessionInfo | null = info.data;

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      // Passkey add / remove need a sign-in from the last 10 minutes.
      if (isReauthRequired(e)) {
        nav.push({ name: 'reauth', next: key === 'add' ? 'passkey' : 'return' });
        return;
      }
      if (!isPasskeyCancel(e))
        setMsg({
          text: t(
            key === 'add' ? passkeyErrorKey(e) : asApiError(e) ? errorKey(e) : 'passkey.failed',
          ),
          tone: 'warn',
        });
    } finally {
      setBusy(null);
    }
  };

  const signOut = async () => {
    if (
      !(await confirm(
        t('account.sessions.signOut'),
        t('account.sessions.confirmOne'),
        t('account.sessions.signOut'),
        t('common.cancel'),
      ))
    )
      return;
    await act('out', async () => {
      await api.signOut().catch(() => {});
      await forget();
    });
  };
  const signOutAll = async () => {
    if (
      !(await confirm(
        t('account.sessions.signOutAll'),
        t('account.sessions.confirmAll'),
        t('account.sessions.signOutAll'),
        t('common.cancel'),
      ))
    )
      return;
    await act('all', async () => {
      await api.signOutAll();
      await forget();
    });
  };
  const add = () => {
    if (!s?.session.recent) return nav.push({ name: 'reauth', next: 'passkey' });
    return act('add', async () => {
      await addPasskey(api);
      setMsg({ text: t('passkey.added'), tone: 'ok' });
      await info.reload();
    });
  };
  const remove = async (id: string, date: string) => {
    if (
      !(await confirm(
        t('account.passkeys.removeLabel', { date }),
        t('account.passkeys.confirmRemove'),
        t('account.passkeys.remove'),
        t('common.cancel'),
      ))
    )
      return;
    await act(`rm${id}`, async () => {
      await api.passkey.remove({ params: { id } });
      await info.reload();
    });
  };

  return (
    <Screen title={t('account.title')}>
      {info.loading && !s ? (
        <Loading />
      ) : !s ? (
        <>
          <Notice text={t(errorKey(info.error))} tone="warn" />
          <Button label={t('common.retry')} onPress={() => void info.reload()} />
        </>
      ) : (
        <>
          {msg ? <Notice small text={msg.text} tone={msg.tone} /> : null}
          <PhraseReminder />
          <CreditCard />
          <Hud eye style={{ gap: S.xs }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
              <Icon name="at" size={24} color={A.accent} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt v="label">{t('account.handle')}</Txt>
                <Txt
                  v="codeLg"
                  selectable
                  accessibilityLabel={`${t('account.handle')}: ${s.account.handle}`}
                  style={{ writingDirection: 'ltr', textAlign: 'left' }}
                >
                  {s.account.handle}
                </Txt>
              </View>
            </View>
            <Txt v="small">
              {t('account.created', { date: dateOnly(s.account.createdOn, locale) })}
            </Txt>
          </Hud>

          <Hud style={{ gap: S.sm }}>
            <SectionHead label={t('account.sessions.title')} icon="deviceMobile" />
            <Txt color={C.fg}>
              {t('account.sessions.this', {
                date: dateOnly(s.session.createdAt, locale),
                method: t(`account.sessions.method.${s.session.method}`),
              })}
            </Txt>
            <Txt v="small">
              {`${t('account.sessions.expires', { date: dateOnly(s.session.expiresAt, locale) })} · ${
                s.otherSessions
                  ? t('account.sessions.others', { count: s.otherSessions })
                  : t('account.sessions.none')
              }`}
            </Txt>
            <Button
              icon="logout"
              label={t('account.sessions.signOut')}
              onPress={signOut}
              busy={busy === 'out'}
            />
          </Hud>

          <Hud style={{ gap: S.sm }}>
            <SectionHead
              label={t('account.passkeys.title')}
              icon="fingerprint"
              trailing={s.passkeys.length ? String(s.passkeys.length) : undefined}
            />
            {s.passkeys.length === 0 ? <Txt v="small">{t('account.passkeys.empty')}</Txt> : null}
            {s.passkeys.map((p) => {
              const date = dateOnly(p.createdOn, locale);
              const meta = [
                p.lastUsedOn
                  ? t('account.passkeys.lastUsed', { date: dateOnly(p.lastUsedOn, locale) })
                  : null,
                t(p.backedUp ? 'account.passkeys.synced' : 'account.passkeys.device'),
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <View key={p.id} style={styles.passkey}>
                  <Icon name="key" size={18} color={C.muted} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt color={C.fg}>{t('account.passkeys.item', { date })}</Txt>
                    <Txt v="small">{meta}</Txt>
                  </View>
                  <Button
                    small
                    kind="danger"
                    icon="trash"
                    label={t('account.passkeys.remove')}
                    hint={t('account.passkeys.removeLabel', { date })}
                    busy={busy === `rm${p.id}`}
                    onPress={() => void remove(p.id, date)}
                  />
                </View>
              );
            })}
            {passkeysSupported() ? (
              <>
                <Button
                  icon="fingerprint"
                  label={t('passkey.add')}
                  onPress={() => void add()}
                  busy={busy === 'add'}
                />
                <Expander title={t('passkey.providerTitle')} icon="info">
                  <Txt v="small">{t('passkey.provider')}</Txt>
                </Expander>
              </>
            ) : (
              <Txt v="small">{t('passkey.unsupported')}</Txt>
            )}
          </Hud>

          <Hud style={{ gap: S.sm }}>
            <SectionHead label={t('account.rotate.title')} icon="shieldLock" />
            <Txt v="small">{t('account.rotate.lede')}</Txt>
            <Button
              icon="key"
              label={t('account.rotate.start')}
              onPress={() => nav.push({ name: 'rotate' })}
            />
            <Button
              small
              icon="shieldLock"
              label={t('phraseCheck.title')}
              onPress={() => nav.push({ name: 'checkPhrase' })}
            />
          </Hud>

          <Hud style={{ gap: S.sm, borderColor: C.redDeep }}>
            <SectionHead label={t('account.danger')} icon="alert" color={C.red} />
            <Button
              kind="danger"
              icon="logout"
              label={t('account.sessions.signOutAll')}
              onPress={signOutAll}
              busy={busy === 'all'}
            />
            <Button
              kind="danger"
              icon="trash"
              label={t('account.delete.submit')}
              hint={t('account.delete.lede')}
              onPress={() =>
                nav.push(s.session.recent ? { name: 'delete' } : { name: 'reauth', next: 'delete' })
              }
            />
          </Hud>
          <Txt v="small">{t('common.supportGeneral', { email: SUPPORT_EMAIL })}</Txt>
        </>
      )}
    </Screen>
  );
}

/* ------------------------------------------------------------------ re-auth (recent sign-in) */

export function ReauthScreen({ next }: { next: 'delete' | 'passkey' | 'return' }) {
  const { t } = useI18n();
  const nav = useNav();
  const { session, signedIn } = useSession();
  useSecureScreen();
  const pow = usePow();
  const [error, setError] = useState<string | null>(null);
  const phrase = usePhraseInput(() => setError(null));
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const proof = await phraseProofFor(session.handle, phrase.words.join(' '));
      const solved = await pow.solve('signin');
      const fresh = await api.phraseSignin({
        body: { handle: session.handle, phraseProof: proof, pow: solved },
      });
      phrase.setText('');
      // End the old session (still the stored token), then keep the fresh one.
      await api.signOut().catch(() => {});
      await signedIn(fresh);
      // Re-auth with the phrase proves it too.
      await phraseCheckStore.markChecked(session.handle);
      if (next === 'delete') nav.replace({ name: 'delete' });
      else if (next === 'return') {
        // The asking screen retries its action (state/pending.ts) with the same choices.
        pendingAction.confirm();
        nav.back();
      } else {
        try {
          await addPasskey(api);
        } catch (e) {
          if (!isPasskeyCancel(e)) setError(t(passkeyErrorKey(e)));
          return;
        }
        nav.back();
      }
    } catch (e) {
      if (!isPowAbort(e))
        setError(t(asApiError(e)?.status === 401 ? 'restore.failed' : errorKey(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t('account.reauth.title')}
      footer={
        <>
          <PowProgress pow={pow} />
          <Button
            kind="eye"
            label={t('account.reauth.submit')}
            disabled={!phrase.valid}
            busy={busy}
            onPress={submit}
          />
        </>
      }
    >
      <Txt>{t(next === 'passkey' ? 'passkey.reauth' : 'account.reauth.lede')}</Txt>
      <PhraseField input={phrase} label={t('restore.phraseLabel')} />
      {error ? <Notice text={error} tone="warn" /> : null}
      <Txt v="small">{t('restore.noStore')}</Txt>
    </Screen>
  );
}

/* ------------------------------------------------------------------ rotate phrase */

export function RotateScreen() {
  const { t } = useI18n();
  const nav = useNav();
  const { session, forget } = useSession();
  const [passkeyMsg, setPasskeyMsg] = useState<string | null>(null);
  const secure = useSecureScreen();
  const [error, setError] = useState<string | null>(null);
  const current = usePhraseInput(() => setError(null));
  const [step, setStep] = useState<'current' | 'show' | 'confirm' | 'done'>('current');
  const [words, setWords] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState(0);
  const [removedPasskeys, setRemovedPasskeys] = useState(0);
  /** The optional 3-word check of the NEW phrase was done. */
  const [newChecked, setNewChecked] = useState(false);

  const start = () => {
    try {
      setWords(generateGhostPhrase(randomBytes));
      setStep('show');
    } catch {
      setError(t('phrase.generateFailed'));
    }
  };

  const submit = async (checkedNew = false) => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const [currentPhraseProof, newPhraseProof] = await Promise.all([
        phraseProofFor(session.handle, current.words.join(' ')),
        phraseProofFor(session.handle, words.join(' ')),
      ]);
      const r = await api.rotatePhrase({ body: { currentPhraseProof, newPhraseProof } });
      current.setText('');
      setWords([]);
      setRevoked(r.revokedSessions);
      // A new phrase starts unchecked unless its 3-word check was just done.
      setNewChecked(checkedNew);
      await (checkedNew
        ? phraseCheckStore.markChecked(session.handle)
        : phraseCheckStore.markUnchecked(session.handle));
      setRemovedPasskeys(r.removedPasskeys ?? 0);
      setStep('done');
    } catch (e) {
      const a = asApiError(e);
      const reason = reasonOf(e);
      // A wrong current phrase is 401 with reason `phrase`; any other 401 is the session (expired
      // or revoked): sign in again, never "the phrase is wrong".
      if (a?.status === 401 && reason !== 'phrase') {
        await forget();
        return;
      }
      setError(
        t(
          reason === 'same_phrase'
            ? 'account.rotate.same'
            : a?.status === 401
              ? 'account.rotate.wrong'
              : errorKey(e),
        ),
      );
      setStep('current');
    } finally {
      setBusy(false);
    }
  };

  const addAgain = async () => {
    setPasskeyMsg(null);
    try {
      await addPasskey(api);
      setPasskeyMsg(t('passkey.added'));
    } catch (e) {
      if (isReauthRequired(e)) return nav.push({ name: 'reauth', next: 'passkey' });
      if (!isPasskeyCancel(e)) setPasskeyMsg(t(passkeyErrorKey(e)));
    }
  };

  if (step === 'done') {
    return (
      <Screen
        title={t('account.rotate.title')}
        footer={<Button kind="eye" label={t('common.done')} onPress={() => nav.back()} />}
      >
        <Notice text={t('account.rotate.done', { count: revoked })} tone="ok" />
        {removedPasskeys > 0 ? <Txt>{t('account.rotate.passkeysRemoved')}</Txt> : null}
        {passkeysSupported() ? (
          <Button label={t('account.rotate.addPasskey')} onPress={() => void addAgain()} />
        ) : null}
        {passkeyMsg ? <Notice text={passkeyMsg} /> : null}
        {!newChecked ? (
          <Button
            icon="shieldLock"
            label={t('phraseCheck.title')}
            onPress={() => nav.replace({ name: 'checkPhrase' })}
          />
        ) : null}
      </Screen>
    );
  }
  if (step === 'show') {
    return (
      <Screen
        title={t('phrase.title')}
        footer={
          <>
            <Button
              kind="eye"
              label={t('phrase.written')}
              busy={busy}
              onPress={() => void submit(false)}
            />
            <Button
              small
              kind="link"
              label={t('phraseCheck.checkNow3')}
              onPress={() => setStep('confirm')}
            />
          </>
        }
      >
        <Txt>{t('phrase.lede')}</Txt>
        {error ? <Notice text={error} tone="warn" /> : null}
        <PhraseGrid words={words} hidden={!secure} />
        <Notice text={t('phrase.warn')} tone="warn" />
        <Txt v="small">{t('phrase.rules')}</Txt>
        <Txt v="small">{t('phrase.secure')}</Txt>
      </Screen>
    );
  }
  if (step === 'confirm') {
    return (
      <Screen title={t('confirm.title')} footer={busy ? <Loading /> : undefined}>
        <ConfirmWords
          words={words}
          onShowAgain={() => setStep('show')}
          onDone={() => void submit(true)}
        />
      </Screen>
    );
  }
  return (
    <Screen
      title={t('account.rotate.title')}
      footer={
        <Button kind="eye" label={t('common.continue')} disabled={!current.valid} onPress={start} />
      }
    >
      <Txt>{t('account.rotate.lede')}</Txt>
      <Notice text={t('account.rotate.passkeysWarn')} tone="warn" />
      <PhraseField input={current} label={t('account.rotate.current')} />
      {error ? <Notice text={error} tone="warn" /> : null}
    </Screen>
  );
}

/* ------------------------------------------------------------------ delete */

export function DeleteScreen() {
  const { t, locale } = useI18n();
  const nav = useNav();
  const { session, forget } = useSession();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Credit left (409 credit_balance): deleting forfeits it, so it needs its own confirmation. */
  const [credit, setCredit] = useState<number | null>(null);
  const [forfeit, setForfeit] = useState(false);
  const match = session && typed.trim().toLowerCase() === session.handle;
  // Credit left: show the forfeit warning before the first tap, not only after a 409.
  useEffect(() => {
    let live = true;
    api.credit
      .get()
      .then((c) => {
        if (live && c.balanceCents > 0) setCredit(c.balanceCents);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount(credit !== null && forfeit ? { query: { forfeitCredit: true } } : {});
      // Say it happened before the app returns to the start screen.
      await new Promise<void>((resolve) =>
        Alert.alert(
          t('account.delete.title'),
          t('account.delete.done'),
          [{ text: t('common.done'), onPress: () => resolve() }],
          { cancelable: true, onDismiss: () => resolve() },
        ),
      );
      if (session) await phraseCheckStore.forget(session.handle);
      await forget();
    } catch (e) {
      if (isReauthRequired(e)) return nav.replace({ name: 'reauth', next: 'delete' });
      if (reasonOf(e) === 'credit_balance') {
        const cents = Number(asApiError(e)?.details?.balanceCents) || 0;
        setCredit(cents);
        setForfeit(false);
        return;
      }
      setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  };
  const amount = credit !== null ? money(credit, 'EUR', locale) : '';
  return (
    <Screen
      title={t('account.delete.title')}
      footer={
        <Button
          kind="danger"
          icon="trash"
          label={
            credit !== null
              ? t('account.delete.forfeitSubmit', { amount })
              : t('account.delete.submit')
          }
          disabled={!match || (credit !== null && !forfeit)}
          busy={busy}
          onPress={submit}
        />
      }
    >
      <Txt>{t('account.delete.lede')}</Txt>
      <Field
        label={t('account.delete.confirmLabel')}
        value={typed}
        onChangeText={setTyped}
        keyboardType="visible-password"
        hint={session ? ltr(session.handle) : undefined}
      />
      {credit !== null ? (
        <View style={{ gap: S.sm }}>
          <Notice text={t('account.delete.credit', { amount })} tone="warn" />
          <Check
            checked={forfeit}
            onChange={setForfeit}
            label={t('account.delete.forfeit', { amount })}
          />
          <Button
            small
            kind="link"
            icon="wallet"
            label={t('credit.open')}
            onPress={() => nav.push({ name: 'credit' })}
          />
        </View>
      ) : null}
      {error ? <Notice text={error} tone="warn" /> : null}
    </Screen>
  );
}

/* ------------------------------------------------------------------ settings */

export function SettingsTab() {
  const A = useAccent();
  const nav = useNav();
  const { t, locale, setLocale, dirPending } = useI18n();
  const items = t('settings.privacy.items', { returnObjects: true }) as unknown as string[];
  const source = SOURCE_URL;
  return (
    <Screen title={t('settings.title')}>
      <View style={{ gap: S.sm }}>
        <SectionHead label={t('settings.language')} icon="language" />
        <Segmented
          label={t('settings.language')}
          value={locale}
          onChange={setLocale}
          plain
          options={APP_LOCALES.map((l) => ({ key: l, label: nativeNameOf(l) }))}
        />
        {dirPending ? <Notice small text={t('settings.rtlNote')} /> : null}
      </View>
      <Hud style={{ gap: S.sm }}>
        <SectionHead label={t('settings.privacy.title')} icon="shieldLock" />
        {Array.isArray(items)
          ? items.map((s) => (
              <View key={s} style={{ flexDirection: 'row', gap: S.sm }}>
                <Icon name="chevronRight" size={16} color={A.accent} />
                <Txt v="small" style={{ flex: 1 }}>
                  {s}
                </Txt>
              </View>
            ))
          : null}
        <Button
          small
          kind="link"
          icon="externalLink"
          label={t('settings.privacy.more')}
          hint={t('common.externalLink')}
          onPress={() => openUrl(privacyGuideUrl(locale))}
        />
      </Hud>
      <Hud style={{ gap: S.sm }}>
        <SectionHead label={t('wallpapers.entry')} icon="deviceMobile" />
        <Txt v="small">{t('wallpapers.entryBody')}</Txt>
        <Button
          small
          icon="chevronRight"
          label={t('wallpapers.title')}
          onPress={() => nav.push({ name: 'wallpapers' })}
        />
      </Hud>
      <Hud style={{ gap: S.sm }}>
        <SectionHead label={t('settings.about.title')} icon="info" />
        <Txt color={C.fg} tabular>
          {t('settings.about.version', { version: APP_VERSION })}
        </Txt>
        <UpdateControls />
        <Txt v="label">{t('settings.about.source')}</Txt>
        {source ? (
          <Button
            small
            kind="link"
            icon="externalLink"
            label={source}
            hint={t('common.externalLink')}
            onPress={() => openUrl(source)}
          />
        ) : (
          <Txt v="small">{t('settings.about.sourcePending')}</Txt>
        )}
        <Txt v="label">{t('settings.about.signing')}</Txt>
        {SIGNING_CERT_SHA256 ? (
          <Term label={t('settings.about.signing')} value={SIGNING_CERT_SHA256} />
        ) : (
          <Txt v="small">{t('settings.about.signingPending')}</Txt>
        )}
        <Txt v="small">{t('settings.about.license')}</Txt>
        <Expander title={t('settings.about.licenses')} icon="receipt">
          <Txt v="small">{t('settings.about.iconsNote')}</Txt>
          <Txt
            v="code"
            selectable
            style={{ fontSize: 11, lineHeight: 16, writingDirection: 'ltr', textAlign: 'left' }}
          >
            {`${TABLER_LICENSE}\n\n${MARKS_NOTICE}`}
          </Txt>
        </Expander>
      </Hud>
      <Txt v="small">{t('settings.company')}</Txt>
    </Screen>
  );
}

/** Settings › About: "Check for updates" and the daily automatic check (state/update.tsx). */
function UpdateControls() {
  const u = useUpdate();
  const { t, locale } = useI18n();
  if (!u.supported) return null;
  const m = u.manual;
  const result =
    m.name === 'current'
      ? t('update.settings.current')
      : m.name === 'available'
        ? t('update.settings.available')
        : m.name === 'error'
          ? t(m.cause === 'offline' ? 'update.settings.offline' : `update.errors.${m.cause}`)
          : null;
  return (
    <View style={{ gap: S.sm }}>
      <Button
        small
        icon="refresh"
        label={t('update.settings.check')}
        busy={m.name === 'checking'}
        onPress={() => void u.check()}
      />
      {result ? (
        <Notice small text={result} tone={m.name === 'error' ? 'warn' : 'neutral'} />
      ) : null}
      {u.prefs.lastCheckAt ? (
        <Txt v="small">
          {t('update.settings.lastChecked', {
            date: dateOnly(new Date(u.prefs.lastCheckAt).toISOString(), locale),
          })}
        </Txt>
      ) : null}
      <Check small checked={u.prefs.auto} onChange={u.setAuto} label={t('update.settings.auto')} />
      <Txt v="small">{t('update.settings.autoHint')}</Txt>
    </View>
  );
}

/** Coin / network marks (packages/icons/NOTICE.md): sources and the trademark rule, in English. */
const MARKS_NOTICE = `Coin and network marks: Simple Icons (CC0-1.0, https://simpleicons.org) and web3icons (MIT, Copyright (c) 0xa3k5, https://web3icons.io), monochrome and unaltered. The marks are trademarks of their owners and are shown only to identify the coin or network.`;

const styles = StyleSheet.create({
  passkey: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    borderTopWidth: 1,
    borderTopColor: C.line,
    paddingTop: S.sm,
  },
});
