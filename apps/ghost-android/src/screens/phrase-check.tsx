/**
 * Recovery phrase check (owner 2026-11-29): the 3-word confirmation after signup is optional, so
 * the app reminds (never blocks) until the phrase is proven once:
 * - PhraseReminder: a dismissible banner on Account and Plans ("Later" hides it for 3 days);
 * - PurchasePhraseCard: once, after the first paid order / credited top-up (money at stake);
 * - CheckPhraseScreen: type the full phrase; it is proven with the phrase sign-in endpoint (we
 *   never store the phrase, so nothing else can verify it) and the fresh session replaces the
 *   current one cleanly.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { phraseProofFor } from '../crypto/ghost-proto';
import { errorKey } from '../lib/errors';
import { ltr } from '../lib/i18n-core';
import { purchaseCardVisible, reminderVisible, verifyPhrase } from '../lib/phrase-check';
import { api } from '../platform/api';
import { useSecureScreen } from '../platform/secure';
import { isPowAbort, usePow } from '../state/hooks';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { phraseCheckStore, usePhraseCheck } from '../state/phrase-check';
import { useSession } from '../state/session';
import { Button, Hud, Notice, PowProgress, Screen, Txt } from '../ui/kit';
import { C, S } from '../ui/theme';
import { PhraseField, usePhraseInput } from './onboarding';

/** "Your recovery phrase isn't checked yet…" [Check now] [Later] while unchecked and not snoozed. */
export function PhraseReminder() {
  const { t } = useI18n();
  const nav = useNav();
  const { handle, state } = usePhraseCheck();
  if (!handle || !state || !reminderVisible(state, Date.now())) return null;
  return (
    <Hud style={{ gap: S.sm, borderColor: C.redDeep }}>
      <Txt color={C.fg}>{t('phraseCheck.banner')}</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>
        <Button
          small
          kind="eye"
          icon="shieldLock"
          label={t('phraseCheck.checkNow')}
          onPress={() => nav.push({ name: 'checkPhrase' })}
        />
        <Button
          small
          label={t('phraseCheck.later')}
          hint={t('phraseCheck.laterHint')}
          onPress={() => void phraseCheckStore.snooze(handle)}
        />
      </View>
    </Hud>
  );
}

/**
 * Once, after the first paid order or credited top-up while the phrase is unchecked. Marked as
 * shown when it appears (it stays for this visit of the screen).
 */
export function PurchasePhraseCard({ paid }: { paid: boolean }) {
  const { t } = useI18n();
  const nav = useNav();
  const { handle, state } = usePhraseCheck();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (paid && handle && state && purchaseCardVisible(state) && !show) {
      setShow(true);
      void phraseCheckStore.purchaseCardSeen(handle);
    }
  }, [paid, handle, state, show]);
  if (!show || !handle || state?.checked) return null;
  return (
    <Hud eye style={{ gap: S.sm }}>
      <Txt color={C.fg}>{t('phraseCheck.purchase')}</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}>
        <Button
          small
          kind="eye"
          icon="shieldLock"
          label={t('phraseCheck.checkNow')}
          onPress={() => nav.push({ name: 'checkPhrase' })}
        />
        <Button small label={t('phraseCheck.later')} onPress={() => setShow(false)} />
      </View>
    </Hud>
  );
}

export function CheckPhraseScreen() {
  const { t } = useI18n();
  const nav = useNav();
  const { session, signedIn } = useSession();
  useSecureScreen();
  const pow = usePow();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const phrase = usePhraseInput(() => setError(null));
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!session) return;
    const handle = session.handle;
    setBusy(true);
    setError(null);
    try {
      const proof = await phraseProofFor(handle, phrase.words.join(' '));
      const solved = await pow.solve('signin');
      const r = await verifyPhrase(() =>
        api.phraseSignin({ body: { handle, phraseProof: proof, pow: solved } }),
      );
      if (r.result === 'ok') {
        phrase.setText('');
        // The check signed in again: end the old session, keep the fresh one.
        await api.signOut().catch(() => {});
        await signedIn(r.session);
        await phraseCheckStore.markChecked(handle);
        setDone(true);
      } else if (r.result === 'wrong') {
        setError(t('phraseCheck.wrong', { handle: ltr(`@${handle}`) }));
      } else if (!isPowAbort(r.error)) {
        setError(t(errorKey(r.error)));
      }
    } catch (e) {
      if (!isPowAbort(e)) setError(t(errorKey(e)));
    } finally {
      setBusy(false);
    }
  };

  if (done)
    return (
      <Screen
        title={t('phraseCheck.title')}
        footer={<Button kind="eye" label={t('common.done')} onPress={() => nav.back()} />}
      >
        <Notice text={t('phraseCheck.ok')} tone="ok" />
      </Screen>
    );
  return (
    <Screen
      title={t('phraseCheck.title')}
      footer={
        <>
          <PowProgress pow={pow} />
          <Button
            kind="eye"
            label={t('phraseCheck.submit')}
            disabled={!phrase.valid}
            busy={busy}
            onPress={submit}
          />
        </>
      }
    >
      <Txt>{t('phraseCheck.lede')}</Txt>
      <PhraseField input={phrase} label={t('restore.phraseLabel')} />
      {error ? <Notice text={error} tone="warn" /> : null}
      <Txt v="small">{t('restore.noStore')}</Txt>
    </Screen>
  );
}
