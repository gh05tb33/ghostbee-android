/**
 * The accent in use (theme.ts ACCENTS): green while the primary eSIM is online, red otherwise.
 * Components read it with useAccent(); the few large accent surfaces (tab indicator, status dot,
 * status line) cross-fade over 300 ms through useAccentFade() unless the system asks for reduced
 * motion. Semantic colours (errors, warnings) never come from here.
 */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import type { AccentName } from '../lib/status';
import { ACCENTS, type Accent } from '../ui/theme';

interface AccentValue {
  a: Accent;
  /** 0 = red, 1 = green (animated). */
  fade: Animated.Value;
}

const Ctx = createContext<AccentValue>({ a: ACCENTS.red, fade: new Animated.Value(0) });

export const FADE_MS = 300;

export function AccentProvider({ name, children }: { name: AccentName; children: ReactNode }) {
  const fade = useRef(new Animated.Value(name === 'green' ? 1 : 0)).current;
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => alive && setReduce(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  useEffect(() => {
    const to = name === 'green' ? 1 : 0;
    if (reduce) {
      fade.setValue(to);
      return;
    }
    const anim = Animated.timing(fade, {
      toValue: to,
      duration: FADE_MS,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [name, reduce, fade]);
  const value = useMemo(() => ({ a: ACCENTS[name], fade }), [name, fade]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The current accent tokens. */
export const useAccent = (): Accent => useContext(Ctx).a;

/** An animated colour between the red and green value of one accent token. */
export function useAccentFade(key: keyof Omit<Accent, 'name'> = 'accent') {
  const { fade } = useContext(Ctx);
  return useMemo(
    () =>
      fade.interpolate({
        inputRange: [0, 1],
        outputRange: [ACCENTS.red[key], ACCENTS.green[key]],
      }),
    [fade, key],
  );
}
