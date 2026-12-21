export const AUTO_START_KEY = "wm-voice:auto-start";

/** Per-device "start in hands-free when opened from the home screen" switch; false without localStorage (SSR, privacy mode). */
export function readAutoStart(): boolean {
  try {
    return localStorage.getItem(AUTO_START_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeAutoStart(on: boolean) {
  try {
    if (on) localStorage.setItem(AUTO_START_KEY, "on");
    else localStorage.removeItem(AUTO_START_KEY);
  } catch {
    // shortcut: storage refused (privacy mode), the switch lasts only for this page view; fine until it matters
  }
}

export function shouldAutoStart(): boolean {
  if (typeof window === "undefined" || !readAutoStart()) return false;
  return window.matchMedia?.("(display-mode: standalone)").matches ?? false;
}
