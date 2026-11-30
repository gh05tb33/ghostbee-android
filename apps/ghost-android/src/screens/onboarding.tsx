/**
 * First run: welcome, choose a handle, see the phrase once, confirm 3 words, proof-of-work +
 * signup; or restore with handle + phrase. The phrase lives only in memory on these screens (route
 * params, dropped by `nav.reset` after signup) and is never stored, logged, sent or copied: only
 * its proof leaves the phone.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  checkMnemonic,
  GHOST_PHRASE_WORDS,
  generateGhostPhrase,
  suggestWords,
} from '../crypto/bip39';
import { phraseProofFor, phraseWords } from '../crypto/ghost-proto';
import { asApiError, errorKey, passkeyErrorKey, reasonOf } from '../lib/errors';
import { checkHandle } from '../lib/handle';
import { privacyGuideUrl } from '../lib/links';
import { isNoCredential, isPasskeyCancel } from '../lib/passkey-json';
import { unknownPhraseWords } from '../lib/phrase-input';
import { api } from '../platform/api';
import { addPasskey, passkeysSupported, signInWithPasskey } from '../platform/passkeys';
import { randomBytes } from '../platform/random';
import { useSecureScreen } from '../platform/secure';
import { useAccent } from '../state/accent';
import { isPowAbort, usePow } from '../state/hooks';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { phraseCheckStore } from '../state/phrase-check';
import { useSession } from '../state/session';
import { Button, Field, Hud, Laser, Notice, PowProgress, Screen, Txt } from '../ui/kit';
import { openUrl } from '../ui/open';
import { C, S } from '../ui/theme';

const hero = require('../../assets/img/hero.webp');
const mark = require('../../assets/brand/splash.png');

/* ------------------------------------------------------------------ welcome */

export function WelcomeScreen() {
  const A = useAccent();
  const { t, locale } = useI18n();
  const nav = useNav();
  const { signedIn } = useSession();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const passkeys = passkeysSupported();

  const passkey = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const s = await signInWithPasskey(api);
      await signedIn(s);
      nav.reset({ name: 'tabs', tab: 'plans' });
    } catch (e) {
      if (isPasskeyCancel(e)) return;
      setMsg(
        t(
          isNoCredential(e)
            ? 'passkey.noCredential'
            : asApiError(e)
              ? errorKey(e)
              : 'passkey.failed',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Image
        source={hero}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        importantForAccessibility="no"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 360, opacity: 0.9 }}
      />
      <View
        style={{
          flex: 1,
          justifyContent: 'flex-end',
          padding: S.lg,
          paddingTop: insets.top + S.xl,
          paddingBottom: Math.max(insets.bottom, S.lg),
          gap: S.lg,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.md }}>
          <Image
            source={mark}
            style={{ width: 56, height: 56 }}
            accessibilityIgnoresInvertColors
            importantForAccessibility="no"
          />
          <View>
            <Txt v="h2" color={C.fg}>
              {t('app.name')}
            </Txt>
            <Txt v="label" color={A.accent}>
              {t('app.tagline')}
            </Txt>
          </View>
        </View>
        <Txt v="hero" accessibilityRole="header">
          {t('welcome.title')}
        </Txt>
        <Txt>{t('welcome.lede')}</Txt>
        <Laser />
        <Button
          kind="eye"
          label={t('welcome.create')}
          onPress={() => nav.push({ name: 'handle' })}
        />
        <Button label={t('welcome.restore')} onPress={() => nav.push({ name: 'restore' })} />
        {passkeys ? <Button label={t('welcome.passkey')} onPress={passkey} busy={busy} /> : null}
        {msg ? <Notice text={msg} tone="warn" /> : null}
        <Txt v="small">{t('welcome.honest')}</Txt>
        <Button
          kind="link"
          label={t('welcome.privacy')}
          hint={t('common.externalLink')}
          onPress={() => openUrl(privacyGuideUrl(locale))}
        />
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ handle */

export function HandleScreen({
  error,
  words,
  checked,
}: {
  error?: 'unavailable';
  /** Kept phrase (handle taken at signup): continue straight to signup with it. */
  words?: string[];
  checked?: boolean;
}) {
  const { t } = useI18n();
  const nav = useNav();
  const next = (handle: string) =>
    words?.length
      ? nav.replace({ name: 'signup', handle, words, checked })
      : nav.push({ name: 'phrase', handle });
  const [value, setValue] = useState('');
  const [touched, setTouched] = useState(false);
  const check = checkHandle(value);
  const issue = check.issues[0];
  const err =
    error === 'unavailable' && !touched
      ? t('handle.unavailable')
      : touched && issue
        ? t(`handle.issues.${issue}`)
        : null;
  return (
    <Screen
      title={t('handle.title')}
      footer={
        <Button
          kind="eye"
          label={t('common.continue')}
          disabled={!check.ok}
          onPress={() => next(check.value)}
        />
      }
    >
      <Txt>{t('handle.lede')}</Txt>
      {words?.length ? <Notice text={t('handle.keptPhrase')} tone="warn" /> : null}
      <Field
        label={t('handle.label')}
        value={value}
        onChangeText={(v) => {
          setValue(v);
          setTouched(true);
        }}
        maxLength={32}
        keyboardType="visible-password"
        hint={t('handle.hint')}
        error={err}
        ok={touched && check.ok ? t('handle.ok') : null}
        returnKeyType="next"
        onSubmitEditing={() => check.ok && next(check.value)}
      />
    </Screen>
  );
}

/* ------------------------------------------------------------------ phrase + confirm */

/**
 * 12 numbered words in a two-column terminal grid. `hidden`: the same grid with dots, until
 * FLAG_SECURE is confirmed (useSecureScreen), so no frame shows the words unprotected.
 */
export function PhraseGrid({ words, hidden }: { words: readonly string[]; hidden?: boolean }) {
  const A = useAccent();
  const { t } = useI18n();
  if (hidden) words = words.map(() => '••••••');
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, direction: 'ltr' }}>
      {words.map((w, i) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: positions are the identity here
          key={i}
          accessible
          accessibilityLabel={hidden ? undefined : t('phrase.word', { n: i + 1, word: w })}
          style={{
            width: '48%',
            flexDirection: 'row',
            gap: S.sm,
            alignItems: 'center',
            borderWidth: 1,
            borderColor: C.line2,
            backgroundColor: C.term,
            paddingHorizontal: S.md,
            minHeight: 48,
          }}
        >
          <Txt v="code" color={A.accent} tabular style={{ width: 26, textAlign: 'right' }}>
            {String(i + 1).padStart(2, '0')}
          </Txt>
          <Txt v="codeLg">{w}</Txt>
        </View>
      ))}
    </View>
  );
}

/** Three positions to check, ascending (CSPRNG; not secret, but no reason to use Math.random). */
function pickPositions(): [number, number, number] {
  const set = new Set<number>();
  while (set.size < 3) {
    const b = randomBytes(1)[0]! % GHOST_PHRASE_WORDS;
    set.add(b);
  }
  return [...set].sort((a, b) => a - b) as [number, number, number];
}

function shuffled<T>(xs: readonly T[]): T[] {
  const a = [...xs];
  const r = randomBytes(a.length);
  for (let i = a.length - 1; i > 0; i--) {
    const j = r[i]! % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Tap word a, b, c in order. `onDone` once all three match. */
export function ConfirmWords({
  words,
  onDone,
  onShowAgain,
}: {
  words: readonly string[];
  onDone: () => void;
  onShowAgain: () => void;
}) {
  const A = useAccent();
  const { t } = useI18n();
  const positions = useMemo(pickPositions, []);
  const choices = useMemo(() => shuffled(words.map((w, i) => ({ w, i }))), [words]);
  const [picked, setPicked] = useState<string[]>([]);
  const [wrong, setWrong] = useState(false);

  const tap = (w: string) => {
    const next = [...picked, w];
    const k = next.length - 1;
    if (words[positions[k]!] !== w) {
      setWrong(true);
      setPicked([]);
      return;
    }
    setWrong(false);
    setPicked(next);
    if (next.length === 3) onDone();
  };

  return (
    <View style={{ gap: S.lg }}>
      <Txt>
        {t('confirm.lede', { a: positions[0] + 1, b: positions[1] + 1, c: positions[2] + 1 })}
      </Txt>
      <View style={{ flexDirection: 'row', gap: S.sm }}>
        {positions.map((p, k) => (
          <View
            key={p}
            accessible
            accessibilityLabel={
              picked[k]
                ? `${t('confirm.slot', { n: p + 1 })}: ${picked[k]}`
                : t('confirm.slotEmpty', { n: p + 1 })
            }
            style={{
              flex: 1,
              minHeight: 64,
              borderWidth: 1,
              borderColor: picked[k] ? A.accent : C.line2,
              backgroundColor: C.term,
              padding: S.sm,
              gap: 2,
            }}
          >
            <Txt v="label">{t('confirm.slot', { n: p + 1 })}</Txt>
            <Txt v="code" color={C.fg}>
              {picked[k] ?? '_'}
            </Txt>
          </View>
        ))}
      </View>
      {wrong ? <Notice text={t('confirm.wrong')} tone="warn" /> : null}
      <Txt v="label">{t('confirm.choices')}</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm, direction: 'ltr' }}>
        {choices.map(({ w, i }) => (
          <View key={i} style={{ minWidth: '30%', flexGrow: 1 }}>
            <Button small label={w} onPress={() => tap(w)} disabled={picked.length >= 3} />
          </View>
        ))}
      </View>
      <Button kind="link" label={t('confirm.showAgain')} onPress={onShowAgain} />
    </View>
  );
}

export function PhraseScreen({ handle }: { handle: string }) {
  const { t } = useI18n();
  const nav = useNav();
  const secure = useSecureScreen();
  const [failed, setFailed] = useState(false);
  const words = useMemo(() => {
    try {
      return generateGhostPhrase(randomBytes);
    } catch {
      setFailed(true);
      return [] as string[];
    }
  }, []);
  const [step, setStep] = useState<'show' | 'confirm'>('show');

  if (failed) {
    return (
      <Screen title={t('phrase.title')}>
        <Notice text={t('phrase.generateFailed')} tone="warn" />
      </Screen>
    );
  }
  if (step === 'confirm') {
    return (
      <Screen title={t('confirm.title')}>
        <ConfirmWords
          words={words}
          onShowAgain={() => setStep('show')}
          onDone={() => nav.replace({ name: 'signup', handle, words, checked: true })}
        />
      </Screen>
    );
  }
  return (
    <Screen
      title={t('phrase.title')}
      footer={
        <>
          {/* Owner 2026-11-29: the check is optional; the app reminds until it is done. */}
          <Button
            kind="eye"
            label={t('phrase.written')}
            onPress={() => nav.replace({ name: 'signup', handle, words })}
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
      <PhraseGrid words={words} hidden={!secure} />
      <Notice text={t('phrase.warn')} tone="warn" />
      <Txt v="small">{t('phrase.rules')}</Txt>
      <Txt v="small">{t('phrase.secure')}</Txt>
    </Screen>
  );
}

/* ------------------------------------------------------------------ signup */

export function SignupScreen({
  handle,
  words,
  checked,
}: {
  handle: string;
  words: string[];
  checked?: boolean;
}) {
  const A = useAccent();
  const { t } = useI18n();
  const nav = useNav();
  const { signedIn } = useSession();
  const pow = usePow();
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'pow' | 'signup'>('pow');
  const [running, setRunning] = useState(true);
  const started = useRef(false);

  const run = async () => {
    setError(null);
    setPhase('pow');
    setRunning(true);
    let done = false;
    try {
      const proof = await phraseProofFor(handle, words.join(' '));
      const solved = await pow.solve('signup');
      setPhase('signup');
      const s = await api.signup({ body: { handle, phraseProof: proof, pow: solved } });
      await signedIn(s);
      // A new account: checked only if the optional 3-word check was done.
      await (checked
        ? phraseCheckStore.markChecked(handle)
        : phraseCheckStore.markUnchecked(handle));
      done = true;
      nav.reset(passkeysSupported() ? { name: 'passkeySetup' } : { name: 'tabs', tab: 'plans' });
    } catch (e) {
      if (isPowAbort(e)) return nav.back();
      // Taken meanwhile: back to the handle (Back still works), with the SAME phrase kept.
      if (reasonOf(e) === 'handle_unavailable')
        return nav.replace({ name: 'handle', error: 'unavailable', words, checked });
      setError(t(errorKey(e)));
    } finally {
      // Never stuck: after a failure the screen offers Retry and Back.
      if (!done) setRunning(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once on mount
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, []);

  return (
    <Screen title={t('signup.title')} noBack={running}>
      <Hud eye>
        <Txt v="label" color={A.accent}>
          {t('pow.title')}
        </Txt>
        {pow.progress !== null ? (
          <PowProgress pow={pow} />
        ) : phase === 'signup' && !error ? (
          <Txt accessibilityLiveRegion="polite">{t('signup.creating')}</Txt>
        ) : null}
      </Hud>
      {error ? <Notice text={error} tone="warn" /> : null}
      {!running ? <Button kind="eye" label={t('common.retry')} onPress={() => void run()} /> : null}
      <Txt v="small">{t('restore.noStore')}</Txt>
    </Screen>
  );
}

/* ------------------------------------------------------------------ phrase input (restore / re-auth / rotate) */

/** `onEdit`: called on every change (screens clear a stale "wrong phrase" error with it). */
export function usePhraseInput(onEdit?: () => void) {
  const { t } = useI18n();
  const [text, setRaw] = useState('');
  const setText = (v: string) => {
    setRaw(v);
    onEdit?.();
  };
  const words = phraseWords(text);
  const check = checkMnemonic(words);
  // The word being typed (no trailing space yet) is not judged until it is finished.
  const typing = !/\s$/.test(text);
  const unknown = unknownPhraseWords(words, typing, GHOST_PHRASE_WORDS);
  let error: string | null = null;
  if (unknown.length) error = t('restore.unknown', { words: unknown.join(', ') });
  else if (words.length > GHOST_PHRASE_WORDS) error = t('restore.length');
  else if (words.length === GHOST_PHRASE_WORDS && !check.ok && check.reason === 'checksum')
    error = t('restore.checksum');
  const last = /\s$/.test(text) ? '' : (words[words.length - 1] ?? '');
  const suggestions =
    words.length <= GHOST_PHRASE_WORDS ? suggestWords(last).filter((w) => w !== last) : [];
  const complete = (w: string) => {
    const head = words.slice(0, -1);
    setText(`${[...head, w].join(' ')} `);
  };
  return {
    text,
    setText,
    words,
    valid: check.ok && words.length === GHOST_PHRASE_WORDS,
    error,
    suggestions,
    complete,
  };
}

export function PhraseField({
  input,
  label,
}: {
  input: ReturnType<typeof usePhraseInput>;
  label: string;
}) {
  const { t } = useI18n();
  return (
    <View style={{ gap: S.sm }}>
      <Field
        label={label}
        value={input.text}
        onChangeText={input.setText}
        multiline
        keyboardType="visible-password"
        hint={t('restore.phraseHint')}
        error={input.error}
        style={{ writingDirection: 'ltr' }}
      />
      <Txt v="small" tabular accessibilityLiveRegion="polite">
        {t('restore.words', { n: Math.min(input.words.length, 99) })}
      </Txt>
      {input.suggestions.length ? (
        <View
          accessibilityLabel={t('restore.suggestions')}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}
        >
          {input.suggestions.map((w) => (
            <Button key={w} small label={w} onPress={() => input.complete(w)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ restore */

export function RestoreScreen() {
  const { t } = useI18n();
  const nav = useNav();
  const { signedIn } = useSession();
  useSecureScreen();
  const pow = usePow();
  const [handle, setHandle] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Editing clears a stale "handle or phrase wrong" message.
  const phrase = usePhraseInput(() => setError(null));
  const [busy, setBusy] = useState(false);
  const h = checkHandle(handle);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const proof = await phraseProofFor(h.value, phrase.words.join(' '));
      const solved = await pow.solve('signin');
      const s = await api.phraseSignin({
        body: { handle: h.value, phraseProof: proof, pow: solved },
      });
      phrase.setText('');
      await signedIn(s);
      // Restoring with the phrase proves it.
      await phraseCheckStore.markChecked(s.account.handle);
      nav.reset({ name: 'tabs', tab: 'plans' });
    } catch (e) {
      if (!isPowAbort(e))
        setError(t(asApiError(e)?.status === 401 ? 'restore.failed' : errorKey(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t('restore.title')}
      footer={
        <>
          {pow.progress !== null ? <PowProgress pow={pow} /> : null}
          <Button
            kind="eye"
            label={t('restore.submit')}
            disabled={!h.ok || !phrase.valid}
            busy={busy}
            onPress={submit}
          />
        </>
      }
    >
      <Txt>{t('restore.lede')}</Txt>
      <Field
        label={t('restore.handleLabel')}
        value={handle}
        onChangeText={setHandle}
        keyboardType="visible-password"
        maxLength={32}
      />
      <PhraseField input={phrase} label={t('restore.phraseLabel')} />
      {error ? <Notice text={error} tone="warn" /> : null}
      <Txt v="small">{t('restore.noStore')}</Txt>
    </Screen>
  );
}

/* ------------------------------------------------------------------ passkey (after signup) */

export function PasskeySetupScreen() {
  const { t } = useI18n();
  const nav = useNav();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const add = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await addPasskey(api);
      setMsg({ text: t('passkey.added'), tone: 'ok' });
      setTimeout(() => nav.reset({ name: 'tabs', tab: 'plans' }), 900);
    } catch (e) {
      if (!isPasskeyCancel(e)) setMsg({ text: t(passkeyErrorKey(e)), tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen
      title={t('passkey.title')}
      noBack
      footer={
        <>
          <Button kind="eye" label={t('passkey.add')} busy={busy} onPress={add} />
          <Button
            label={t('passkey.skip')}
            onPress={() => nav.reset({ name: 'tabs', tab: 'plans' })}
          />
        </>
      }
    >
      <Notice text={t('signup.done')} tone="ok" />
      <Txt>{t('passkey.lede')}</Txt>
      <Hud>
        <Txt>{t('passkey.provider')}</Txt>
      </Hud>
      {msg ? <Notice text={msg.text} tone={msg.tone} /> : null}
    </Screen>
  );
}
