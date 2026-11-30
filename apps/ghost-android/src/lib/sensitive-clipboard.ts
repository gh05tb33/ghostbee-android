/**
 * Copy with clean-up: a sensitive value (the activation code) is copied with the "sensitive" flag
 * and cleared from the clipboard after 60 s if it is still there. Android 10+ only lets the app
 * read the clipboard while it is in front, so a clear that could not check is retried when the
 * app comes back (`onForeground`). Payment address / amount are copied without the flag and not
 * cleared (the user pastes them into a wallet, often after more than a minute).
 *
 * The recovery phrase is never copied: no screen offers it.
 */
export const CLEAR_AFTER_MS = 60_000;

export interface ClipboardNative {
  copy(text: string, sensitive: boolean): Promise<boolean>;
  clearIfOurs(): Promise<'none' | 'cleared' | 'changed' | 'unknown'>;
}

export function createSensitiveClipboard(
  native: ClipboardNative | null,
  timers: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (h: unknown) => void;
  } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
) {
  let timer: unknown = null;
  let pending = false;

  const attempt = async () => {
    timer = null;
    if (!native || !pending) return;
    const r = await native.clearIfOurs().catch(() => 'unknown' as const);
    // 'unknown': not readable now; stay pending until the app is in front again.
    if (r !== 'unknown') pending = false;
  };

  return {
    /** True when the clipboard now holds `text`. */
    async copy(text: string, sensitive: boolean): Promise<boolean> {
      if (!native) return false;
      const ok = await native.copy(text, sensitive).catch(() => false);
      if (timer !== null) timers.clear(timer);
      timer = null;
      pending = ok && sensitive;
      if (pending) timer = timers.set(() => void attempt(), CLEAR_AFTER_MS);
      return ok;
    },
    /** AppState → active: retry a clear that is due. */
    onForeground(): Promise<void> {
      return pending && timer === null ? attempt() : Promise.resolve();
    },
    get pending() {
      return pending;
    },
  };
}
