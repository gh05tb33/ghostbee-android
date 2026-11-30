/**
 * Settings › Live wallpapers: the ten animated GhostBee wallpapers (modules/ghost-wallpaper), each
 * with its still preview, "Set as wallpaper" (the system preview of that live wallpaper, else the
 * live wallpaper list) and "Use as still image" (the system crop-and-set screen), plus the 100
 * still wallpapers on ghostbee.io. The system sets the wallpaper: the app asks for no permission.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState, Image, View } from 'react-native';
import { STATIC_WALLPAPERS_URL } from '../lib/links';
import {
  liveNote,
  stillNote,
  WALLPAPERS,
  type WallpaperId,
  type WallpaperNote,
} from '../lib/wallpapers';
import { wallpapers } from '../platform/wallpaper';
import { useI18n } from '../state/i18n';
import { Button, Chip, Hud, Notice, Screen, Txt } from '../ui/kit';
import { openUrl } from '../ui/open';
import { C, S } from '../ui/theme';
import { WALLPAPER_PREVIEWS } from '../ui/wallpaper-previews';

const NOTE_TONE: Record<WallpaperNote, 'warn' | 'neutral'> = {
  chooser: 'neutral',
  stillChooser: 'neutral',
  blocked: 'warn',
  failed: 'warn',
  stillFailed: 'warn',
};

export function WallpapersScreen() {
  const { t } = useI18n();
  const [current, setCurrent] = useState<WallpaperId | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ id: WallpaperId; key: WallpaperNote } | null>(null);

  const refresh = useCallback(() => {
    void wallpapers.current().then(setCurrent);
  }, []);
  // Coming back from the system picker: show which one is set now.
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const run = async (id: WallpaperId, kind: 'live' | 'still') => {
    setBusy(`${kind}:${id}`);
    setNote(null);
    try {
      const key =
        kind === 'live'
          ? liveNote(await wallpapers.setLive(id))
          : stillNote(await wallpapers.setStill(id));
      setNote(key ? { id, key } : null);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen title={t('wallpapers.title')}>
      <Txt>{t('wallpapers.lede')}</Txt>
      {WALLPAPERS.map((w) => {
        const name = t(`wallpapers.styles.${w.id}.name`);
        return (
          <Hud key={w.id} style={{ gap: S.md }}>
            <View style={{ flexDirection: 'row', gap: S.md }}>
              <Image
                source={WALLPAPER_PREVIEWS[w.id]}
                resizeMode="cover"
                accessible
                accessibilityRole="image"
                accessibilityLabel={t('wallpapers.preview', { name })}
                accessibilityIgnoresInvertColors
                style={{
                  width: 81,
                  height: 180,
                  borderWidth: 1,
                  borderColor: C.line2,
                  backgroundColor: C.bg,
                }}
              />
              <View style={{ flex: 1, gap: S.sm }}>
                <Txt v="h2" color={C.fg} accessibilityRole="header">
                  {name}
                </Txt>
                <Txt v="small">{t(`wallpapers.styles.${w.id}.desc`)}</Txt>
                {current === w.id ? (
                  <Chip tone="active" icon="check" label={t('wallpapers.inUse')} />
                ) : null}
              </View>
            </View>
            <Button
              kind="eye"
              icon="deviceMobile"
              label={t('wallpapers.setLive')}
              a11yLabel={`${t('wallpapers.setLive')}: ${name}`}
              busy={busy === `live:${w.id}`}
              disabled={busy !== null}
              onPress={() => void run(w.id, 'live')}
            />
            <Button
              label={t('wallpapers.setStill')}
              a11yLabel={`${t('wallpapers.setStill')}: ${name}`}
              busy={busy === `still:${w.id}`}
              disabled={busy !== null}
              onPress={() => void run(w.id, 'still')}
            />
            {note?.id === w.id ? (
              <Notice
                small
                tone={NOTE_TONE[note.key]}
                text={t(`wallpapers.${note.key}`, { name })}
              />
            ) : null}
          </Hud>
        );
      })}
      <Button
        small
        kind="link"
        icon="externalLink"
        label={t('wallpapers.more')}
        hint={t('common.externalLink')}
        onPress={() => void openUrl(STATIC_WALLPAPERS_URL)}
      />
      <Txt v="small">{t('wallpapers.privacy')}</Txt>
    </Screen>
  );
}
