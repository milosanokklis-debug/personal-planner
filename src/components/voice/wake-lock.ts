export type WakeLock = { request: () => Promise<void>; release: () => Promise<void> };

/** Keeps the screen on while wanted; re-acquires when the tab becomes visible again. No-op without the Wake Lock API. */
export function createWakeLock(): WakeLock {
  let sentinel: WakeLockSentinel | null = null;
  let wanted = false;
  let listening = false;

  const acquire = async () => {
    if (typeof navigator === "undefined" || !navigator.wakeLock) return;
    try {
      sentinel = await navigator.wakeLock.request("screen");
    } catch {
      sentinel = null; // denied (low battery, hidden tab): the screen may sleep, nothing else breaks
    }
  };

  const onVisible = async () => {
    if (wanted && document.visibilityState === "visible" && (!sentinel || sentinel.released)) await acquire();
  };

  return {
    async request() {
      wanted = true;
      if (!listening && typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisible);
        listening = true;
      }
      await acquire();
    },
    async release() {
      wanted = false;
      if (listening) {
        document.removeEventListener("visibilitychange", onVisible);
        listening = false;
      }
      const s = sentinel;
      sentinel = null;
      try {
        await s?.release();
      } catch {
        // already released by the browser
      }
    },
  };
}
