/**
 * Settings › Live wallpapers renders its ten entries and starts the system screens with the
 * right service component. react-native and the UI kit are replaced by plain host elements (no
 * device, no RN renderer); the native module is a fake, everything between (platform/wallpaper,
 * lib/wallpapers, the real EN strings) is the app's own code.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  setLive: vi.fn(async (_c: string) => 'direct'),
  setStill: vi.fn(async (_id: string) => 'crop'),
  currentLive: vi.fn(async () => null as string | null),
  openUrl: vi.fn(async (_u: string) => true),
  buttons: [] as { label: string; a11yLabel?: string; onPress: () => void }[],
}));

vi.mock('../modules/ghost-wallpaper', () => ({
  GhostWallpaper: { setLive: h.setLive, setStill: h.setStill, currentLive: h.currentLive },
}));

vi.mock('react-native', () => {
  const host =
    (tag: string) =>
    ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) =>
      createElement(tag, { 'aria-label': accessibilityLabel }, children);
  return {
    View: host('div'),
    Image: host('img'),
    AppState: { addEventListener: () => ({ remove() {} }) },
  };
});

vi.mock('../src/ui/kit', () => {
  const box =
    (tag: string) =>
    ({ children, title, text, label }: Record<string, unknown>) =>
      createElement(
        tag,
        null,
        ...[title, text, label].filter((x) => typeof x === 'string'),
        children as ReactNode,
      );
  return {
    Screen: box('main'),
    Hud: box('section'),
    Txt: box('p'),
    Chip: box('em'),
    Notice: box('aside'),
    Button: (p: { label: string; a11yLabel?: string; onPress: () => void }) => {
      h.buttons.push(p);
      return createElement('button', { type: 'button' }, p.label);
    },
  };
});

vi.mock('../src/ui/open', () => ({ openUrl: h.openUrl }));
vi.mock('../src/ui/wallpaper-previews', () => ({
  WALLPAPER_PREVIEWS: {
    rain: 1,
    radar: 2,
    eye: 3,
    online: 4,
    glitch: 5,
    crt: 6,
    terminal: 7,
    wire: 8,
    hive: 9,
    stars: 10,
  },
}));
vi.mock('../src/state/i18n', async () => {
  const { createAppI18n } = await import('../src/lib/i18n-core');
  const i18n = createAppI18n('en');
  return { useI18n: () => ({ t: i18n.getFixedT('en', 'ghostApp'), locale: 'en' }) };
});

const { WallpapersScreen } = await import('../src/screens/wallpapers');

function render() {
  h.buttons.length = 0;
  return renderToStaticMarkup(createElement(WallpapersScreen));
}

describe('WallpapersScreen', () => {
  beforeEach(() => {
    h.setLive.mockClear();
    h.setStill.mockClear();
    h.openUrl.mockClear();
  });

  it('lists the ten styles with previews and both actions', () => {
    const html = render();
    expect(html).toContain('<main>Live wallpapers');
    for (const name of [
      'Code rain',
      'Radar',
      'Eye',
      'Online',
      'Glitch',
      'CRT',
      'Terminal',
      'Wire',
      'Honeycomb',
      'Starfield',
    ]) {
      expect(html).toContain(`aria-label="Preview of ${name}"`);
      expect(h.buttons.some((b) => b.a11yLabel === `Set as wallpaper: ${name}`)).toBe(true);
      expect(h.buttons.some((b) => b.a11yLabel === `Use as still image: ${name}`)).toBe(true);
    }
    expect(html.match(/<section>/g)).toHaveLength(10);
    expect(html).toContain('100 still wallpapers on ghostbee.io');
  });

  it('"Set as wallpaper" asks for that style\'s service component', async () => {
    render();
    const want: Record<string, string> = {
      'Code rain': 'io.ghostbee.app.wallpaper.CodeRainWallpaper',
      Radar: 'io.ghostbee.app.wallpaper.RadarWallpaper',
      Eye: 'io.ghostbee.app.wallpaper.EyeWallpaper',
      Online: 'io.ghostbee.app.wallpaper.OnlineWallpaper',
      Glitch: 'io.ghostbee.app.wallpaper.GlitchWallpaper',
      CRT: 'io.ghostbee.app.wallpaper.CrtWallpaper',
      Terminal: 'io.ghostbee.app.wallpaper.TerminalWallpaper',
      Wire: 'io.ghostbee.app.wallpaper.WireWallpaper',
      Honeycomb: 'io.ghostbee.app.wallpaper.HoneycombWallpaper',
      Starfield: 'io.ghostbee.app.wallpaper.StarfieldWallpaper',
    };
    for (const [name, cls] of Object.entries(want)) {
      h.buttons.find((b) => b.a11yLabel === `Set as wallpaper: ${name}`)!.onPress();
      await vi.waitFor(() => expect(h.setLive).toHaveBeenLastCalledWith(cls));
    }
    expect(h.setLive).toHaveBeenCalledTimes(10);
  });

  it('"Use as still image" asks for the still of that style; the link opens ghostbee.io', async () => {
    render();
    h.buttons.find((b) => b.a11yLabel === 'Use as still image: Online')!.onPress();
    await vi.waitFor(() => expect(h.setStill).toHaveBeenCalledWith('online'));
    h.buttons.find((b) => b.label === '100 still wallpapers on ghostbee.io')!.onPress();
    expect(h.openUrl).toHaveBeenCalledWith('https://ghostbee.io/wallpapers');
  });
});
