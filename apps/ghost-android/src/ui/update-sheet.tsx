/**
 * The update sheet (state/update.tsx): a compact panel at the bottom of every screen while an
 * update is offered or running. "GhostBee X.Y.Z is available" → Update / Later; download progress
 * with Cancel; the "Install unknown apps" step; the system installer; a clear error (the file is
 * always deleted). Nothing is shown while there is nothing to say.
 */
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fileSize, keepUnits } from '../lib/format';
import { notesFor } from '../lib/update';
import { useAccent } from '../state/accent';
import { useI18n } from '../state/i18n';
import { useUpdate } from '../state/update';
import { Icon } from './icons';
import { Brackets, Button, Progress, Txt } from './kit';
import { C, S } from './theme';

export function UpdateSheet() {
  const u = useUpdate();
  const { t, locale } = useI18n();
  const A = useAccent();
  const insets = useSafeAreaInsets();
  const p = u.phase;
  if (p.name === 'idle') return null;

  const latest = 'latest' in p ? p.latest : null;
  const title =
    p.name === 'updated'
      ? t('update.updated', { version: p.version })
      : t('update.available', { version: latest?.version ?? '' });
  const note = latest ? notesFor(latest, locale) : null;

  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;
  switch (p.name) {
    case 'available':
      body = (
        <>
          <Txt v="small" tabular>
            {t('update.meta', { size: fileSize(p.latest.size, locale, t) })}
          </Txt>
          {note ? (
            <Txt v="small" color={C.fg} numberOfLines={4}>
              {note}
            </Txt>
          ) : null}
          {p.notice === 'cancelled' ? <Txt v="small">{t('update.cancelled')}</Txt> : null}
        </>
      );
      actions = (
        <>
          <Grow>
            <Button label={t('update.later')} onPress={u.later} />
          </Grow>
          <Grow>
            <Button kind="eye" icon="download" label={t('update.update')} onPress={u.update} />
          </Grow>
        </>
      );
      break;
    case 'downloading': {
      const frac = p.total > 0 ? p.received / p.total : 0;
      body = (
        <Progress
          fraction={frac}
          label={keepUnits(
            t('update.downloading', {
              pct: Math.floor(frac * 100),
              done: fileSize(p.received, locale, t),
              size: fileSize(p.total, locale, t),
            }),
          )}
        />
      );
      actions = (
        <Grow>
          <Button label={t('common.cancel')} onPress={u.cancel} />
        </Grow>
      );
      break;
    }
    case 'verifying':
      body = <Progress fraction={1} label={t('update.verifying')} />;
      break;
    case 'permission':
      body = (
        <>
          <Txt v="small" color={C.fg}>
            {t('update.permissionBody')}
          </Txt>
          {p.settingsFailed ? <Txt v="small">{t('update.settingsFailed')}</Txt> : null}
        </>
      );
      actions = (
        <>
          <Grow>
            <Button label={t('update.later')} onPress={u.later} />
          </Grow>
          <Grow>
            <Button
              kind="eye"
              icon="settings"
              label={t('update.openSettings')}
              onPress={u.openSettings}
            />
          </Grow>
        </>
      );
      break;
    case 'installing':
      body = (
        <Txt v="small" color={C.fg}>
          {/* The system dialog opens right away; its own status can lag behind. */}
          {t('update.confirm')}
        </Txt>
      );
      actions = (
        <Grow>
          <Button label={t('update.later')} onPress={u.later} />
        </Grow>
      );
      break;
    case 'error':
      body = (
        <Txt v="small" color={C.fg}>
          {t(`update.errors.${p.key}`)}
        </Txt>
      );
      actions = (
        <>
          <Grow>
            <Button label={t('update.later')} onPress={u.later} />
          </Grow>
          <Grow>
            <Button icon="refresh" label={t('update.retry')} onPress={u.update} />
          </Grow>
        </>
      );
      break;
    case 'updated':
      actions = (
        <Grow>
          <Button label={t('update.close')} onPress={u.dismiss} />
        </Grow>
      );
      break;
  }

  const warn = p.name === 'error';
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        start: 0,
        end: 0,
        bottom: 0,
        backgroundColor: C.panel,
        borderTopWidth: 2,
        borderTopColor: warn ? C.red : A.accent,
        paddingHorizontal: S.lg,
        paddingTop: S.md,
        paddingBottom: Math.max(insets.bottom, S.md),
        gap: S.sm,
      }}
    >
      <Brackets />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}>
        <Icon
          name={p.name === 'updated' ? 'check' : warn ? 'alert' : 'download'}
          size={20}
          color={warn ? C.red : A.accent}
        />
        <Txt v="h2" accessibilityRole="header" style={{ flex: 1, fontSize: 17, lineHeight: 22 }}>
          {title}
        </Txt>
      </View>
      {body}
      {actions ? <View style={{ flexDirection: 'row', gap: S.sm }}>{actions}</View> : null}
    </View>
  );
}

function Grow({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1 }}>{children}</View>;
}
